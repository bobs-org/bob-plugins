// bob-ledger-tools JavaScript mirror of bob-cli's Pomodoro theme contract.
// The shared fixture is copied verbatim from bob-cli; the Rust suite is the
// source of truth. Cases marked `rust_only` are skipped (none exist yet).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");

class TestMarkdownView {}
class TestPlugin {
  constructor(app) {
    this.app = app;
  }
}

const EDITOR_INFO_FIELD = {};
const LIVE_PREVIEW_FIELD = {};

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownRenderChild: class {},
      MarkdownView: TestMarkdownView,
      Notice: class {},
      Platform: { isDesktopApp: false },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      editorInfoField: EDITOR_INFO_FIELD,
      editorLivePreviewField: LIVE_PREVIEW_FIELD,
    };
  }
  if (request === "@codemirror/state") {
    return {
      Prec: { highest: (value) => value },
      StateEffect: { define: () => ({ of: (value) => ({ value }) }) },
      RangeSetBuilder: class {
        constructor() {
          this.adds = [];
        }

        add(from, to, value) {
          this.adds.push({ from, to, value });
        }

        finish() {
          return this.adds;
        }
      },
    };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
      ViewPlugin: { fromClass: (cls, options) => ({ cls, options }) },
      Decoration: { none: {}, mark: (spec) => spec, widget: (spec) => spec },
      WidgetType: class {},
    };
  }
  if (request === "@codemirror/language") {
    return { syntaxTree: () => ({ resolveInner: () => null }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

let LedgerToolsPlugin;
try {
  LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
} finally {
  Module._load = originalLoad;
}

const {
  pomodoroThemeComponentsOf,
  pomodoroThemeComponentsWithOffsets,
  pomodoroThemeFallbackHue,
  pomodoroThemeResolveHue,
  pomodoroThemeParseJournalLine,
  pomodoroThemeFoldEvents,
  pomodoroThemeRankHistory,
  pomodoroThemeSimilarKeys,
  pomodoroThemePillModels,
  pomodoroThemesDecodeReport,
  pomodoroThemesDecodeWrite,
  POMODORO_THEMES_PLUGIN_DATA_KEY,
  pomodoroThemesSanitizeReport,
  pomodoroThemeIsReservedClockPrefix,
  pomodoroThemeIsReservedAgentTypeName,
  pomodoroThemeSanitizeConfiguredEntries,
  pomodoroThemeResolveExpansion,
  pomodoroThemeRowAccelerator,
  pomodoroThemeTypeAccelerators,
  pomodoroThemeAcceleratorRange,
  pomodoroThemeNameOffsetInLine,
  pomodoroThemeNormalizeKey,
  pomodoroThemeCanonicalName,
  pomodoroThemeInlineFields,
  pomodoroThemeTaskFieldState,
  pomodoroThemeSetTaskTheme,
  pomodoroThemeClearTaskTheme,
  pomodoroThemeLedgerNames,
  pomodoroThemeSuggestWithDiagnostics,
  pomodoroThemeNoteDefault,
  pomodoroThemeDefaultTypeName,
  typeComponents,
  typeAgrees,
  agreeEntry,
  settleClosed,
  planRetype,
  planLanding,
  planSplit,
  mergeNames,
  narrowClosed,
  shed,
  planPlacement,
  planRelocation,
} = LedgerToolsPlugin.helpers;

const fixturePath = path.join(
  __dirname,
  "../plugins/bob-ledger-tools/scripts/fixtures/pomodoro_themes/vectors.json",
);
const rootFixturePath = path.join(__dirname, "fixtures/pomodoro_themes/vectors.json");
const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

test("root and Ledger Tools vector copies stay byte-identical", () => {
  assert.equal(fs.readFileSync(rootFixturePath, "utf8"), fs.readFileSync(fixturePath, "utf8"));
});

test("vector copies stay byte-identical with bob-cli", { skip: BOB_CLI_SKIP }, () => {
  const canonical = fs.readFileSync(bobCliFixturePath("pomodoro_themes", "vectors.json"), "utf8");
  assert.equal(fs.readFileSync(fixturePath, "utf8"), canonical);
  assert.equal(fs.readFileSync(rootFixturePath, "utf8"), canonical);
});

test("theme vectors: components split and key like bob", () => {
  assert.ok(fixture.components.length > 0, "vectors carry components cases");
  for (const item of fixture.components) {
    if (item.rust_only) {
      continue;
    }
    const got = pomodoroThemeComponentsOf(item.input).map((component) => ({
      raw: component.raw,
      key: component.key,
    }));
    assert.deepEqual(got, item.expected, `components: ${item.name}`);
  }
});

test("theme vectors: hue rule includes configured colors and unconfigured mute", () => {
  assert.ok(fixture.hue.length > 0, "vectors carry hue cases");
  for (const item of fixture.hue) {
    if (item.rust_only) {
      continue;
    }
    const got = pomodoroThemeResolveHue(item.key, {
      pin: item.pin,
      exempt: item.exempt,
      areas: item.areas,
      configured: item.configured,
    });
    assert.deepEqual(
      got,
      { hue: item.expected.hue, hue_source: item.expected.hue_source },
      `hue: ${item.name}`,
    );
  }
});

test("theme vectors: journal fold is last writer wins with rename moves", () => {
  assert.ok(fixture.fold.length > 0, "vectors carry fold cases");
  for (const item of fixture.fold) {
    if (item.rust_only) {
      continue;
    }
    const events = [];
    item.events.forEach((event, index) => {
      const parsed = pomodoroThemeParseJournalLine(
        event.raw,
        "fixture.jsonl",
        index + 1,
      );
      if (parsed) {
        events.push(parsed);
      }
    });
    const { byKey } = pomodoroThemeFoldEvents(events);
    const got = {};
    for (const [key, pref] of Object.entries(byKey)) {
      got[key] = { hidden: pref.hidden, pin: pref.pin };
    }
    assert.deepEqual(got, item.expected, `fold: ${item.name}`);
  }
});

test("theme vectors: history rank is exact, prefix, then substring", () => {
  assert.ok(fixture.rank.length > 0, "vectors carry rank cases");
  for (const item of fixture.rank) {
    if (item.rust_only) {
      continue;
    }
    const ranked = pomodoroThemeRankHistory(
      item.themes,
      item.query,
      new Set(item.exclusions),
    ).map((theme) => theme.name);
    assert.deepEqual(ranked, item.expected, `rank: ${item.name}`);
  }
});

test("theme hash hues match the known collisions", () => {
  assert.equal(pomodoroThemeFallbackHue("bob"), "magenta");
  assert.equal(pomodoroThemeFallbackHue("blog"), "orange");
  assert.equal(pomodoroThemeFallbackHue("sase"), "orange");
});

test("theme similar keys follow the near-duplicate rule", () => {
  const themes = [
    { key: "sase", name: "SASE", last_used: "2026-10-22" },
    { key: "sase v18", name: "SASE V18", last_used: "2026-10-21" },
    { key: "fix", name: "FIX", last_used: "2026-10-20" },
    { key: "fixes", name: "FIXES", last_used: "2026-10-19" },
    { key: "books", name: "BOOKS", last_used: "2026-10-21" },
    { key: "book", name: "BOOK", last_used: "2026-10-18" },
  ];
  // Punctuation modulo: SASE-V18 matches SASE V18.
  assert.deepEqual(pomodoroThemeSimilarKeys("sase-v18", themes), ["sase v18"]);
  // Plural: FIX matches FIXES.
  assert.deepEqual(pomodoroThemeSimilarKeys("fix", themes), ["fixes"]);
  // Singular: BOOKS matches BOOK.
  assert.deepEqual(pomodoroThemeSimilarKeys("books", themes), ["book"]);
  // Short queries stay quiet.
  assert.deepEqual(pomodoroThemeSimilarKeys("bo", themes), []);
  // Exact self matches are excluded.
  assert.ok(!pomodoroThemeSimilarKeys("fix", themes).includes("fix"));
});

test("theme decode accepts a schema 1 report and rejects the rest", () => {
  const good = pomodoroThemesDecodeReport(
    JSON.stringify({
      schema_version: 1,
      today: "2026-10-24",
      window_days: 90,
      counts: {},
      themes: [
        {
          key: "bob",
          name: "BOB",
          hue: "magenta",
          hue_source: "hash",
          pinned: false,
          hidden: false,
          exempt: false,
          last_used: "2026-10-24",
          days_used: 26,
          entries: 49,
          today: "open",
        },
      ],
      hints: [],
      renamed_reappeared: [],
      warnings: [],
    }),
    "",
  );
  assert.equal(good.ok, true);
  assert.equal(good.report.themes.length, 1);
  assert.equal(good.report.themes[0].hue, "magenta");
  assert.deepEqual(pomodoroThemesDecodeReport("not json", "boom").code, "bad-json");
  assert.deepEqual(
    pomodoroThemesDecodeReport(JSON.stringify({ schema_version: 2 }), "").code,
    "schema-mismatch",
  );
  assert.deepEqual(
    pomodoroThemesDecodeReport(JSON.stringify({ schema_version: 1 }), "").code,
    "bad-shape",
  );
});

test("theme decode keeps configured vocabulary and row flags", () => {
  const decoded = pomodoroThemesDecodeReport(
    JSON.stringify({
      schema_version: 1,
      counts: { configured: 1 },
      configured_themes: [{ key: "build", name: "BUILD", color: "yellow" }],
      themes: [
        { key: "build", name: "BUILD", hue: "yellow", hue_source: "config", configured: true },
        { key: "snack", name: "SNACK", hue: null, hue_source: "unconfigured", configured: false },
      ],
    }),
    "",
  );
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.report.configured_themes, [
    { key: "build", name: "BUILD", color: "yellow" },
  ]);
  assert.equal(decoded.report.counts.configured, 1);
  assert.equal(decoded.report.themes[0].hue_source, "config");
  assert.equal(decoded.report.themes[0].configured, true);
  assert.equal(decoded.report.themes[1].hue_source, "unconfigured");
  assert.equal(decoded.report.themes[1].configured, false);
});

test("themes API reports vocabulary membership and returns null without a configured block", () => {
  const plugin = new LedgerToolsPlugin({});
  plugin.pomodoroThemesCache = {
    report: {
      ...LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
      configured_themes: [{ key: "build", name: "BUILD", color: "yellow" }],
      themes: [
        { key: "build", name: "BUILD", configured: true },
        { key: "inventory", name: "INVENTORY", configured: true },
        { key: "snack", name: "SNACK", configured: false },
      ],
    },
  };
  assert.equal(plugin.pomodoroThemeIsConfigured("BUILD"), true);
  assert.equal(plugin.pomodoroThemeIsConfigured("INVENTORY"), true);
  assert.equal(plugin.pomodoroThemeIsConfigured("SNACK"), false);
  plugin.pomodoroThemesCache = {
    report: LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
  };
  assert.equal(plugin.pomodoroThemeIsConfigured("SNACK"), null);
});

test("themes API isVocabularyName closes minting to configured types", () => {
  const plugin = new LedgerToolsPlugin({});
  plugin.pomodoroThemesCache = {
    report: {
      ...LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
      configured_themes: [
        { key: "build", name: "BUILD", color: "yellow" },
        { key: "read", name: "READ", color: "blue" },
      ],
      themes: [
        { key: "build", name: "BUILD", configured: true },
        { key: "read", name: "READ", configured: true },
        { key: "later", name: "LATER", configured: true },
        { key: "snack", name: "SNACK", configured: false },
      ],
    },
  };
  const api = plugin.pomodoroThemesApi();
  assert.equal(api.isVocabularyName("BUILD"), true);
  assert.equal(api.isVocabularyName("build + read"), true);
  assert.equal(api.isVocabularyName("SNACK"), false);
  assert.equal(api.isVocabularyName("BUILD + SNACK"), false);
  // Inventory labels report configured but are not vocabulary names, so
  // they do not pass the predicate Bob-cli mirrors in `mintable_name`.
  assert.equal(api.isVocabularyName("LATER"), false);
  assert.equal(api.isVocabularyName(""), true);
  assert.equal(api.isVocabularyName("(unnamed)"), true);
  plugin.pomodoroThemesCache = {
    report: LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
  };
  const open = plugin.pomodoroThemesApi();
  assert.equal(open.isVocabularyName("SNACK"), true);
  assert.equal(open.isVocabularyName("LATER"), true);
  assert.equal(open.isVocabularyName(""), true);
});

test("themes API Recent rows include configured never-used names in config order and omit strays", () => {
  const plugin = new LedgerToolsPlugin({});
  plugin.pomodoroThemesCache = {
    report: {
      ...LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
      configured_themes: [
        { key: "build", name: "BUILD", color: "yellow" },
        { key: "write", name: "WRITE", color: "violet" },
      ],
      themes: [
        { key: "build", name: "BUILD", hue: "yellow", hue_source: "config", configured: true, hidden: false, last_used: "2026-10-23", days_used: 4 },
        { key: "snack", name: "SNACK", hue: null, hue_source: "unconfigured", configured: false, hidden: false, last_used: "2026-10-24", days_used: 1 },
      ],
    },
  };
  const rows = plugin.pomodoroThemeHistoryRows({ query: "", limit: 12 });
  assert.deepEqual(rows.map((row) => row.name), ["BUILD", "WRITE"]);
  assert.deepEqual(rows.map((row) => row.configured_order), [0, 1]);
  assert.equal(rows[1].last_used, "");
});

test("theme write decode maps refusals and pre-writer bob output", () => {
  const ok = pomodoroThemesDecodeWrite(
    JSON.stringify({ ok: true, key: "books" }),
    "",
  );
  assert.equal(ok.ok, true);
  const refusal = pomodoroThemesDecodeWrite(
    JSON.stringify({ ok: false, code: "unknown_theme", message: "Nope." }),
    "",
  );
  assert.deepEqual(
    { ok: refusal.ok, code: refusal.code },
    { ok: false, code: "unknown_theme" },
  );
  const legacy = pomodoroThemesDecodeWrite(
    "error: unrecognized subcommand 'themes'",
    "",
  );
  assert.deepEqual(
    { ok: legacy.ok, code: legacy.code },
    { ok: false, code: "unsupported" },
  );
});

test("theme components carry byte offsets excluding quotes and plus", () => {
  const parts = pomodoroThemeComponentsWithOffsets("BOB + DECKS");
  assert.deepEqual(
    parts.map((part) => [part.raw, part.key, part.start, part.end]),
    [
      ["BOB", "bob", 0, 3],
      ["DECKS", "decks", 6, 11],
    ],
  );
});

test("theme pill models mark exempt components muted", () => {
  const pills = pomodoroThemePillModels("BOB + GTD", (key) =>
    key === "gtd" ? { hue: null, hue_source: "exempt" } : { hue: "magenta", hue_source: "hash" },
  );
  assert.deepEqual(
    pills.map((pill) => [pill.text, pill.hue, pill.hueSource, pill.muted]),
    [
      ["BOB", "magenta", "hash", false],
      ["GTD", null, "exempt", true],
    ],
  );
});

test("a type named after a grey area mutes in pills, the area map, and the Stats type lane", () => {
  const helpers = LedgerToolsPlugin.helpers;
  const pills = pomodoroThemePillModels("GTD + DEV", (key) =>
    key === "gtd" ? { hue: null, hue_source: "area" } : { hue: "blue", hue_source: "area" },
  );
  assert.deepEqual(
    pills.map((pill) => [pill.text, pill.hue, pill.hueSource, pill.muted]),
    [
      ["GTD", null, "area", true],
      ["DEV", "blue", "area", false],
    ],
  );
  assert.equal(helpers.pomodoroThemeHueIsMuted({ hue: null, hue_source: "area" }), true);
  assert.equal(helpers.pomodoroThemeHueIsMuted({ hue: null, hueSource: "area" }), true);
  assert.equal(helpers.pomodoroThemeHueIsMuted({ hue: "blue", hue_source: "area" }), false);
  assert.equal(helpers.pomodoroThemeHueIsMuted({ hue: null, hue_source: "exempt" }), true);
  assert.equal(helpers.pomodoroThemeHueIsMuted({ hue: "red", hue_source: "hash" }), false);
  assert.equal(helpers.pomodoroThemeHueIsMuted(null), false);
  const ref = helpers.statsThemeRef(
    { theme_hues: { gtd: { name: "GTD", hue: null, hue_source: "area" } } },
    "GTD",
  );
  assert.deepEqual([ref.hue, ref.gray, ref.hue_source], ["gray", true, "area"]);
  const frontmatter = {
    "gtd.md": { type: [["area"]], parent: [["root"]], color: "Grey" },
    "quiet.md": { type: [["area"]], parent: [["root.md"]], color: "gray" },
    "dev.md": { type: [["area"]], parent: [["area"]], color: "blue" },
    "job.md": { type: [["area"]], parent: [["area"]], color: "ultraviolet" },
    "inbox.md": { type: [["area"]], parent: [["gtd"]], color: "red" },
    "nested/love.md": { type: [["area"]], parent: [["root"]], color: "magenta" },
  };
  const plugin = new LedgerToolsPlugin({
    vault: { getMarkdownFiles: () => Object.keys(frontmatter).map((path) => ({ path })) },
    metadataCache: { getCache: (path) => ({ frontmatter: frontmatter[path] }) },
  });
  assert.deepEqual(plugin.pomodoroThemesAreasMap(), {
    gtd: null,
    quiet: null,
    dev: "blue",
    job: helpers.pomodoroThemeFallbackHue("job"),
  });
  assert.deepEqual(
    pomodoroThemeResolveHue("gtd", { exempt: ["plan"], areas: plugin.pomodoroThemesAreasMap() }),
    { hue: null, hue_source: "area" },
  );

  // Configured vault.root_file=life recognizes [[life]] / [[LIFE]] / [[life.md]]
  // and legacy [[area]], while ignoring decoy [[root]], sub/life.md, and tag pages.
  const { PluginClass: LifePlugin, helpers: L } = require("./vault-root-test-helper.cjs").loadPluginWithVaultRoot("bob-ledger-tools", { rootFile: "life" });
  const lifeFm = {
    "gtd.md": { type: [["area"]], parent: [["life"]], color: "Grey" },
    "dev.md": { type: [["area"]], parent: [["LIFE"]], color: "blue" },
    "body.md": { type: [["area"]], parent: [["life.md"]], color: "orange" },
    "legacy.md": { type: [["area"]], parent: [["area"]], color: "green" },
    "decoy.md": { type: [["area"]], parent: [["root"]], color: "red" },
    "nested_ref.md": { type: [["area"]], parent: [["sub/life"]], color: "yellow" },
    "sub/life.md": { type: [["area"]], parent: [["life"]], color: "magenta" },
    "_generated/tag_pages/topic/root.md": { type: [["area"]], parent: [["life"]], color: "violet" },
  };
  const lifePlugin = new LifePlugin({
    vault: { getMarkdownFiles: () => Object.keys(lifeFm).map((p) => ({ path: p })) },
    metadataCache: { getCache: (p) => ({ frontmatter: lifeFm[p] }) },
  });
  assert.deepEqual(lifePlugin.pomodoroThemesAreasMap(), {
    gtd: null,
    dev: "blue",
    body: "orange",
    legacy: "green",
  });
  assert.equal(L.vaultRootStem(), "life");
});

test("theme pill models mark unconfigured components muted and outlined", () => {
  const pills = pomodoroThemePillModels("SNACK", () => ({
    hue: null,
    hue_source: "unconfigured",
    configured: false,
  }));
  assert.deepEqual(
    [pills[0].configured, pills[0].unconfigured, pills[0].muted],
    [false, true, true],
  );
});

test("Live Preview waits until the cursor leaves an unconfigured theme name", () => {
  const plugin = new LedgerToolsPlugin({});
  const name = "SNACK";
  plugin.pomodoroThemesCache = {
    report: {
      ...LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
      configured_themes: [{ key: "build", name: "BUILD", color: "yellow" }],
      themes: [{
        key: "snack",
        name,
        hue: null,
        hue_source: "unconfigured",
        configured: false,
        hidden: false,
        days_used: 1,
      }],
    },
  };
  const content = `## Pomodoros\n- [ ] () — ${name}`;
  const nameOffset = content.indexOf(name);
  const makeView = (head) => ({
    state: {
      doc: {
        toString: () => content,
        lineAt: (position) => ({
          number: content.slice(0, position).split("\n").length,
        }),
      },
      field: (field) => field === EDITOR_INFO_FIELD
        ? { file: { path: "2026/20261028.md" } }
        : true,
      selection: { main: { head } },
    },
  });
  const duringTyping = plugin.buildPomodoroThemeDecorations(makeView(nameOffset + 1));
  const typingClass = duringTyping[0].value.class;
  assert.ok(typingClass.includes("bob-pomo-theme-unknown"));
  assert.ok(!typingClass.includes("bob-pomo-theme-unconfigured"));

  const afterTyping = plugin.buildPomodoroThemeDecorations(makeView(0));
  const committedClass = afterTyping[0].value.class;
  assert.ok(committedClass.includes("bob-pomo-theme-unconfigured"));
  assert.ok(committedClass.includes("bob-pomo-theme-muted"));
  assert.match(afterTyping[0].value.attributes.title, /not in your types$/);
});

test("theme name offsets anchor at the em dash of a ledger line", () => {
  const slot = pomodoroThemeNameOffsetInLine("- [ ] (08:00-08:25) — BOB + DECKS");
  assert.ok(slot, "ledger line has a name tail");
  assert.equal("- [ ] (08:00-08:25) — BOB + DECKS".slice(slot.nameStart, slot.nameEnd), "BOB + DECKS");
  assert.equal(pomodoroThemeNameOffsetInLine("- [ ] ()"), null);
  assert.equal(pomodoroThemeNameOffsetInLine("  - [ ] () — INDENTED"), null);
});

function obsidianYamlScalar(raw) {
  const text = String(raw || "").trim();
  if (!text) {
    return null;
  }
  if (text.startsWith("[[") && text.endsWith("]]")) {
    return [[text.slice(2, -2)]];
  }
  if (text.startsWith("[") && text.endsWith("]")) {
    return text
      .slice(1, -1)
      .split(",")
      .map((item) => obsidianYamlScalar(item));
  }
  if (text.startsWith('"') && text.endsWith('"')) {
    return JSON.parse(text);
  }
  if (text.startsWith("'") && text.endsWith("'")) {
    return text.slice(1, -1).replace(/''/g, "'");
  }
  if (/^(?:true|false)$/i.test(text)) {
    return text.toLowerCase() === "true";
  }
  if (/^-?\d+(?:\.\d+)?$/.test(text)) {
    return Number(text);
  }
  return text;
}

function obsidianFrontmatter(markdown) {
  const lines = String(markdown || "").split("\n");
  if (String(lines[0] || "").trimEnd() !== "---") {
    return {};
  }
  let close = 1;
  while (close < lines.length && String(lines[close] || "").trimEnd() !== "---") {
    close += 1;
  }
  const yamlLines = lines.slice(1, close);
  const frontmatter = {};
  for (let index = 0; index < yamlLines.length; index += 1) {
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]*(.*))$/.exec(yamlLines[index]);
    if (!match) {
      continue;
    }
    const key = match[1];
    const raw = match[2];
    if (raw) {
      frontmatter[key] = obsidianYamlScalar(raw);
      continue;
    }
    const values = [];
    let next = index + 1;
    while (next < yamlLines.length) {
      const child = /^[ \t]*-[ \t]*(.*)$/.exec(yamlLines[next]);
      if (child) {
        values.push(obsidianYamlScalar(child[1]));
        next += 1;
        continue;
      }
      if (!String(yamlLines[next] || "").trim()) {
        next += 1;
        continue;
      }
      break;
    }
    frontmatter[key] = values.length > 0 ? values : null;
  }
  return frontmatter;
}

function createThemeMiniVault(notes) {
  const files = new Map();
  const caches = new Map();
  for (const [pathName, markdown] of Object.entries(notes || {})) {
    const file = { path: pathName };
    files.set(pathName, file);
    caches.set(pathName, { frontmatter: obsidianFrontmatter(markdown) });
  }
  const normalizeTarget = (target) => {
    const value = String(target || "").split("|")[0].split("#")[0].trim();
    return value.replace(/\.md$/i, "").replace(/^\/+/, "");
  };
  const metadataCache = {
    getFileCache(file) {
      return file && caches.get(file.path) || null;
    },
    getCache(file) {
      return file && caches.get(file.path) || null;
    },
    getFirstLinkpathDest(target, sourcePath) {
      const value = normalizeTarget(target);
      if (!value) {
        return null;
      }
      const withExtension = /\.md$/i.test(value) ? value : `${value}.md`;
      if (files.has(withExtension)) {
        return files.get(withExtension);
      }
      const sourceDir = String(sourcePath || "").split("/").slice(0, -1).join("/");
      const relative = sourceDir ? `${sourceDir}/${withExtension}` : withExtension;
      if (files.has(relative)) {
        return files.get(relative);
      }
      const basename = withExtension.split("/").pop();
      const matches = [...files.entries()].filter(([pathName]) => pathName.split("/").pop() === basename);
      return matches.length === 1 ? matches[0][1] : null;
    },
  };
  const vault = {
    getAbstractFileByPath(pathName) {
      return files.get(pathName) || null;
    },
  };
  return { files, caches, metadataCache, vault };
}

function catalogForSuggest(live = []) {
  const names = new Map([
    ["write", "WRITE"],
    ["build", "BUILD"],
    ["read", "READ"],
    ["fix", "FIX"],
    ["plan", "PLAN"],
    ["chore", "CHORE"],
  ]);
  const known = new Set(names.keys());
  for (const item of live) {
    const key = pomodoroThemeNormalizeKey(item);
    if (key) {
      known.add(key);
      if (!names.has(key)) {
        names.set(key, key.replace(/[a-z]/g, (letter) => letter.toUpperCase()));
      }
    }
  }
  return { names, known };
}

function assertThemeSuggestion(id, expected, got) {
  if (expected == null) {
    assert.equal(got, null, id);
    return;
  }
  assert.ok(got, `${id}: expected a suggestion`);
  assert.equal(got.source, expected.source, id);
  assert.equal(got.label, expected.label, id);
  assert.equal(got.theme.key, expected.theme_key, id);
  assert.equal(got.theme.name, expected.theme_name, id);
  assert.equal(got.theme.known !== false, expected.known, id);
  assert.equal(got.repair || null, expected.repair || null, id);
  if (expected.from) {
    assert.ok(got.from, `${id}: expected note origin`);
    for (const key of ["path", "stem", "kind"]) {
      assert.equal(got.from[key], expected.from[key], `${id}: from.${key}`);
    }
    assert.deepEqual(got.from.chain, expected.from.chain, `${id}: from.chain`);
  } else {
    assert.equal(Object.hasOwn(got, "from"), false, `${id}: unexpected from`);
  }
  if (expected.inherited) {
    assert.ok(got.inherited, `${id}: expected inherited suggestion`);
    assertThemeSuggestion(id + ".inherited", expected.inherited, got.inherited);
  } else if (got.source === "task") {
    assert.equal(Object.hasOwn(got, "inherited"), true, `${id}: task carries explicit inherited null`);
    assert.equal(got.inherited, null, `${id}: inherited is null`);
  } else {
    assert.equal(Object.hasOwn(got, "inherited"), false, `${id}: no inherited member`);
  }
}

test("theme fixture preserves preselect vectors from bob-cli", () => {
  assert.ok(Array.isArray(fixture.preselect));
  assert.equal(fixture.preselect.length, 7);
});

test("theme task-field vectors execute parse, byte-preserving setters, and clear", () => {
  assert.ok(fixture.task_field.length > 0);
  for (const item of fixture.task_field) {
    if (item.rust_only) {
      continue;
    }
    if (item.op === "parse") {
      const result = pomodoroThemeTaskFieldState(item.line);
      assert.equal(result.state, item.state, `task_field: ${item.id}`);
      if (item.state === "set") {
        assert.equal(result.value, item.value, `task_field: ${item.id}`);
      }
      if (item.state === "repair") {
        assert.equal(result.repair, item.repair, `task_field: ${item.id}`);
      }
    } else if (item.op === "set") {
      assert.equal(
        pomodoroThemeSetTaskTheme(item.before, item.name),
        item.after,
        `task_field: ${item.id}`,
      );
    } else if (item.op === "clear") {
      assert.equal(
        pomodoroThemeClearTaskTheme(item.before),
        item.after,
        `task_field: ${item.id}`,
      );
    } else {
      assert.fail(`unknown task_field op ${item.op}`);
    }
  }
});

function routingSources(caseItem) {
  return {
    vocab: caseItem.vocab,
    exempt: caseItem.exempt,
    inventory: caseItem.inventory,
  };
}

test("type vectors: agreement answers the D5 invariant", () => {
  assert.ok(fixture.agree.length > 0, "vectors carry agree cases");
  for (const item of fixture.agree) {
    if (item.rust_only) {
      continue;
    }
    assert.equal(
      typeAgrees(item.task, item.entry, routingSources(item)),
      item.expected,
      `agree: ${item.name}`,
    );
  }
});

test("type vectors: open entry names agree with all Task Link outcomes", () => {
  assert.ok(fixture.agree_entry.length > 0, "vectors carry agree_entry cases");
  for (const item of fixture.agree_entry) {
    if (item.rust_only) continue;
    const got = agreeEntry({
      name: item.entry,
      open: item.open,
      children: item.children,
    }, routingSources(item));
    assert.equal(got.name, item.expected.name, `agree_entry name: ${item.name}`);
    assert.deepEqual(got.added, item.expected.added, `agree_entry added: ${item.name}`);
    assert.deepEqual(got.removed, item.expected.removed, `agree_entry removed: ${item.name}`);
    assert.equal(got.unrepaired.length, (item.expected.unrepaired || []).length,
      `agree_entry unrepaired count: ${item.name}`);
    got.unrepaired.forEach((actual, index) => {
      const expected = item.expected.unrepaired[index];
      assert.equal(actual.code, expected.code, `agree_entry code: ${item.name}`);
      if (expected.key !== undefined) {
        assert.equal(actual.key, expected.key, `agree_entry key: ${item.name}`);
      }
    });
  }
});

test("type vectors: closed names settle to worked types", () => {
  assert.ok(fixture.settle.length > 0, "vectors carry settle cases");
  for (const item of fixture.settle) {
    if (item.rust_only) continue;
    assert.equal(
      settleClosed(item.entry, item.worked, routingSources(item)),
      item.expected,
      `settle: ${item.name}`,
    );
  }
});

test("type vectors: landing mirrors the R2 merge/retype rule", () => {
  assert.ok(fixture.land.length > 0, "vectors carry land cases");
  for (const item of fixture.land) {
    if (item.rust_only) {
      continue;
    }
    const got = planLanding(
      {
        field: item.field,
        effectiveKey: item.effective,
        effectiveName: item.effective_name,
        inheritedKey: item.inherited,
        destination: item.destination,
        selector: item.selector,
        retype: item.retype,
        question: item.question,
        tabPick: item.tab_pick,
      },
      routingSources(item),
    );
    assert.equal(got.kind, item.expected.kind, `land kind: ${item.name}`);
    if (item.expected.name !== undefined) {
      assert.equal(got.name, item.expected.name, `land name: ${item.name}`);
    }
    if (item.expected.key !== undefined) {
      assert.equal(got.key, item.expected.key, `land key: ${item.name}`);
    }
  }
});

test("type vectors: merged names dedupe components in first-spelling order", () => {
  assert.ok(fixture.merge.length > 0, "vectors carry merge cases");
  for (const item of fixture.merge) {
    assert.equal(mergeNames(item.base, item.others), item.expected, `merge: ${item.name}`);
  }
});

test("type vectors: shed removes only types whose final link left", () => {
  assert.ok(fixture.shed.length > 0, "vectors carry shed cases");
  for (const item of fixture.shed) {
    if (item.rust_only) continue;
    assert.equal(
      shed(item.entry, item.before, item.after, routingSources(item)),
      item.expected,
      `shed: ${item.name}`,
    );
  }
});

test("type vectors: close narrows to worked types while preserving labels and order", () => {
  assert.ok(fixture.narrow.length > 0, "vectors carry narrow cases");
  for (const item of fixture.narrow) {
    if (item.rust_only) continue;
    assert.equal(
      narrowClosed(item.entry, item.worked, routingSources(item)),
      item.expected,
      `narrow: ${item.name}`,
    );
  }
});

test("type vectors: split partitions a merged Pomodoro by type", () => {
  assert.ok(fixture.split.length > 0, "vectors carry split cases");
  for (const item of fixture.split) {
    if (item.rust_only) {
      continue;
    }
    const got = planSplit(
      {
        name: item.entry,
        open: item.open,
        linkKeys: item.link_keys,
        splitSelectors: item.split,
      },
      routingSources(item),
    );
    assert.equal(got.kind, item.expected.kind, `split kind: ${item.name}`);
    if (item.expected.kind === "ok") {
      assert.equal(got.remaining, item.expected.remaining, `split remaining: ${item.name}`);
      assert.deepEqual(got.created, item.expected.created, `split created: ${item.name}`);
    } else {
      assert.equal(got.code, item.expected.code, `split code: ${item.name}`);
    }
  }
});

test("type vectors: placement picks the Pomodoro for a type", () => {
  assert.ok(fixture.place.length > 0, "vectors carry place cases");
  const kinds = {
    entry: "entry",
    create: "create",
    already_queued: "alreadyQueued",
    no_type: "noType",
  };
  for (const item of fixture.place) {
    if (item.rust_only) {
      continue;
    }
    const got = planPlacement({
      typeKey: item.type,
      typeName: item.type_name,
      entries: item.entries,
      exempt: item.exempt,
      alreadyQueued: item.already_queued,
    });
    assert.equal(got.kind, kinds[item.expected.kind], `place kind: ${item.name}`);
    if (item.expected.index !== undefined) {
      assert.equal(got.index, item.expected.index, `place index: ${item.name}`);
    }
    if (item.expected.name !== undefined) {
      assert.equal(got.name, item.expected.name, `place name: ${item.name}`);
    }
  }
});

test("type vectors: relocation moves the live link with a type", () => {
  assert.ok(fixture.relocate.length > 0, "vectors carry relocate cases");
  const kinds = {
    unchanged: "unchanged",
    rename_entry: "renameEntry",
    append_component: "appendComponent",
    move_to: "moveTo",
    rename_placeholder: "renamePlaceholder",
    create_below: "createBelow",
  };
  for (const item of fixture.relocate) {
    if (item.rust_only) {
      continue;
    }
    const got = planRelocation({
      entries: item.entries,
      liveLink: item.live_link,
      typeKey: item.type,
      typeName: item.type_name,
      sources: routingSources(item),
    });
    assert.equal(got.kind, kinds[item.expected.kind], `relocate kind: ${item.name}`);
    if (item.expected.index !== undefined) {
      assert.equal(got.index, item.expected.index, `relocate index: ${item.name}`);
    }
    if (item.expected.new_name !== undefined) {
      assert.equal(got.newName, item.expected.new_name, `relocate name: ${item.name}`);
    }
    if (item.expected.from !== undefined) {
      assert.equal(got.from, item.expected.from, `relocate from: ${item.name}`);
    }
    if (item.expected.to !== undefined) {
      assert.equal(got.to, item.expected.to, `relocate to: ${item.name}`);
    }
    if (item.expected.name !== undefined) {
      assert.equal(got.name, item.expected.name, `relocate create: ${item.name}`);
    }
    if (item.expected.code !== undefined) {
      assert.equal(got.code, item.expected.code, `relocate code: ${item.name}`);
    }
  }
});

test("theme suggestion vectors execute Rust precedence, origins, diagnostics, and live names", () => {
  assert.ok(fixture.suggest.cases.length > 0);
  assert.deepEqual(obsidianFrontmatter(fixture.suggest.notes["unindented_list.md"]).theme, ["WRITE"]);
  const miniVault = createThemeMiniVault(fixture.suggest.notes);
  for (const item of fixture.suggest.cases) {
    const config = item.config
      ? {
        reading_theme: item.config.reading_theme,
        exempt: item.config.exempt,
        default_type: item.config.default_type,
      }
      : { readingTheme: "READ", exempt: ["PLAN"] };
    const result = pomodoroThemeSuggestWithDiagnostics({
      path: item.residence,
      line: item.line || "",
      newTask: item.new_task === true,
      dailyPath: "2026/20261028.md",
      metadataCache: miniVault.metadataCache,
      vault: miniVault.vault,
      catalog: catalogForSuggest(item.live || []),
      config,
    });
    assertThemeSuggestion(item.id, item.expected, result.suggestion);
    assert.deepEqual(
      result.warnings.map((warning) => [warning.code, warning.path || null]),
      (item.warnings || []).map((warning) => [warning.code, warning.path || null]),
      `suggest warnings: ${item.id}; result=${JSON.stringify(result)}`,
    );
  }
});

test("task-theme API is additive, path-bound, and read-only", () => {
  const todayPath = "2026/20261028.md";
  const todayText = "## Pomodoros\n- [ ] () — UNSAVED\n";
  const taskText = "- [ ] Write the tests ^write-tests";
  const miniVault = createThemeMiniVault({
    "Task.md": "---\ntype: [[project]]\ntheme: BUILD\n---\n",
    "NoTheme.md": "---\ntype: [[note]]\n---\n",
  });
  const leaves = [
    { view: { file: { path: "Other.md" }, editor: { getValue: () => "- [ ] Wrong active file" } } },
    { view: { file: { path: todayPath }, editor: { getValue: () => todayText } } },
    { view: { file: { path: "Task.md" }, editor: { getValue: () => "- [ ] Current editor [theme:: FIX] ^id" } } },
    { view: { file: { path: "NoTheme.md" }, editor: { getValue: () => "- [ ] Explicit [theme:: CUSTOM] ^id" } } },
  ];
  const plugin = new LedgerToolsPlugin({
    metadataCache: miniVault.metadataCache,
    vault: miniVault.vault,
    workspace: { getLeavesOfType: () => leaves },
  });
  plugin.currentTodayDailyPath = () => todayPath;
  plugin.pomodoroThemesCache = {
    report: {
      ...LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
      themes: [{ key: "hidden", name: "HIDDEN", hidden: true }],
      configured_themes: [],
    },
  };
  plugin.pomodoroThemeHueFor = () => ({ hue: "blue", hue_source: "area", configured: null });
  let spawned = 0;
  let writes = 0;
  plugin.themesSpawnFetch = () => {
    spawned += 1;
  };
  miniVault.vault.modify = () => {
    writes += 1;
  };

  const api = plugin.pomodoroThemesApi();
  assert.equal(Object.isFrozen(api), true);
  for (const member of [
    "available", "fetch", "snapshot", "isConfigured", "isVocabularyName", "hueFor", "componentsOf",
    "historyRows", "similarTo", "hide", "unhide", "color", "rename", "onChange",
    "suggestFor", "taskThemeOf", "setTaskTheme", "clearTaskTheme", "isKnownTheme",
    "effectiveTypeFor", "typeComponentsOf", "typeAgrees", "agreeEntry", "settleClosed", "agreeLedgerEntries", "planRetype", "planLanding", "planSplit", "mergeNames", "narrowClosed", "shed", "isMeetName", "planPlacement", "planRelocation",
  ]) {
    assert.equal(typeof api[member], "function", `themes.${member} is present`);
  }
  assert.equal(api.isKnownTheme("HIDDEN"), true, "hidden catalog entries stay known");
  assert.equal(api.isKnownTheme("UNSAVED"), true, "open daily editor names are known");
  const knownThemeSuggestion = api.suggestFor({
    path: "Task.md",
    line: 1,
    text: "- [ ] Explicit [theme:: UNSAVED] ^unsaved-theme",
  });
  assert.equal(knownThemeSuggestion.theme.key, "unsaved");
  assert.equal(Object.hasOwn(knownThemeSuggestion.theme, "known"), false,
    "Rust ThemeRef omits known=true");
  assert.equal(Object.hasOwn(knownThemeSuggestion.theme, "configured"), false,
    "Rust ThemeRef omits an unavailable configured flag");
  const liveSuggestion = api.suggestFor({ path: "Task.md", line: 1, text: taskText });
  assert.equal(liveSuggestion.source, "note");
  assert.equal(liveSuggestion.theme.name, "BUILD");
  assert.equal(Object.hasOwn(liveSuggestion.theme, "known"), true);
  assert.equal(liveSuggestion.theme.known, false, "catalog-only spelling stays explicitly unknown");

  const editorSuggestion = api.suggestFor({ path: "Task.md", line: 1 });
  assert.equal(editorSuggestion.source, "task");
  assert.equal(editorSuggestion.theme.key, "fix");
  assert.equal(editorSuggestion.inherited.theme.key, "build");
  const nullInherited = api.suggestFor({ path: "NoTheme.md", line: 1 });
  assert.equal(nullInherited.source, "task");
  assert.equal(Object.hasOwn(nullInherited, "inherited"), true);
  assert.equal(nullInherited.inherited, null);

  assert.equal(api.suggestFor({ path: "Task.md", line: 3 }), null);
  assert.equal(api.suggestFor({ path: "Missing.md", line: 1, text: "- [ ] Plain task" }), null);
  assert.equal(api.taskThemeOf("- [ ] X (theme ::  WRITE )").value, "WRITE");
  assert.equal(api.taskThemeOf("- [ ] X [type:: BUILD] [theme:: FIX] ^id").state, "repair");
  assert.equal(api.taskThemeOf("- [ ] X [type:: BUILD] ^id").value, "BUILD");
  assert.equal(api.setTaskTheme("- [ ] 😀 Café [fresh:: 2026-10-28]", "WRITE"),
    "- [ ] 😀 Café [type:: WRITE] [fresh:: 2026-10-28]");
  assert.equal(api.setTaskTheme("- [ ] Café [theme:: WRITE] ^id", "FIX"),
    "- [ ] Café [type:: FIX] ^id");
  assert.equal(api.clearTaskTheme("- [ ] Café [theme:: WRITE] ^id"), "- [ ] Café ^id");
  assert.equal(api.clearTaskTheme("- [ ] Café [type:: WRITE] [theme:: FIX] ^id"), "- [ ] Café ^id");
  assert.equal(spawned, 0, "synchronous suggestions do not fetch history");
  assert.equal(writes, 0, "field helpers do not mutate the vault");
});

test("note defaults read task_type first with a conflict warning", () => {
  assert.deepEqual(pomodoroThemeNoteDefault({ task_type: "BUILD", theme: "FIX" }), {
    kind: "name",
    name: "BUILD",
    conflict: true,
  });
  assert.deepEqual(pomodoroThemeNoteDefault({ theme: "WRITE" }), {
    kind: "name",
    name: "WRITE",
  });
  assert.deepEqual(pomodoroThemeNoteDefault({ task_type: "off", theme: "off" }), {
    kind: "off",
  });
  assert.deepEqual(pomodoroThemeNoteDefault({ task_type: "   " }), { kind: "absent" });
  assert.deepEqual(pomodoroThemeNoteDefault({ task_type: ["BUILD"] }), { kind: "invalid" });
  assert.equal(pomodoroThemeDefaultTypeName({ default_type: "chore" }), "CHORE");
  assert.equal(pomodoroThemeDefaultTypeName({ defaultType: " off " }), null);
  assert.equal(pomodoroThemeDefaultTypeName({}), null);
  assert.equal(pomodoroThemeDefaultTypeName({ default_type: 7 }), null);
});

test("suggestion cascade falls through to plan.default_type", () => {
  const miniVault = createThemeMiniVault({
    "job.md": "---\ntype: [[area]]\ncolor: aqua\ntheme: WRITE\n---\n",
    "both.md": "---\ntype: [[project]]\nparent: [[job]]\ntask_type: BUILD\ntheme: FIX\n---\n",
  });
  const base = {
    dailyPath: "2026/20261028.md",
    metadataCache: miniVault.metadataCache,
    vault: miniVault.vault,
    catalog: catalogForSuggest(),
  };
  const withDefault = (extra = {}) => ({
    ...base,
    config: { readingTheme: "READ", exempt: ["PLAN"], default_type: "CHORE", ...extra },
  });
  // No note default anywhere: the global default applies.
  const fallback = pomodoroThemeSuggestWithDiagnostics({
    ...withDefault(),
    path: "nowhere.md",
    line: "- [ ] Plain task ^x",
  });
  assert.equal(fallback.suggestion.source, "default");
  assert.equal(fallback.suggestion.label, "default type");
  assert.equal(fallback.suggestion.theme.key, "chore");
  // `off` stops the note walk but still falls through to the default.
  const offChild = createThemeMiniVault({
    "dev.md": "---\ntype: [[area]]\ncolor: blue\ntheme: BUILD\n---\n",
    "off_child.md": "---\ntype: [[project]]\nparent: [[dev]]\ntheme: off\n---\n",
  });
  const offResult = pomodoroThemeSuggestWithDiagnostics({
    ...withDefault(),
    metadataCache: offChild.metadataCache,
    vault: offChild.vault,
    path: "off_child.md",
    line: "- [ ] No default here ^none",
  });
  assert.equal(offResult.suggestion.source, "default");
  assert.equal(offResult.suggestion.theme.key, "chore");
  // Daily notes have no walk of their own, so the default applies.
  const daily = pomodoroThemeSuggestWithDiagnostics({
    ...withDefault(),
    path: "2026/20261028.md",
    line: "- [ ] Plain task ^x",
  });
  assert.equal(daily.suggestion.source, "default");
  // A note default still beats the global default.
  const noted = pomodoroThemeSuggestWithDiagnostics({
    ...withDefault(),
    path: "job.md",
    line: "- [ ] Work in job ^job",
  });
  assert.equal(noted.suggestion.source, "note");
  assert.equal(noted.suggestion.theme.key, "write");
  // Without a configured default the walk stays empty.
  const noDefault = pomodoroThemeSuggestWithDiagnostics({
    ...base,
    config: { readingTheme: "READ", exempt: ["PLAN"] },
    path: "nowhere.md",
    line: "- [ ] Plain task ^x",
  });
  assert.equal(noDefault.suggestion, null);
  // Closed tasks never take the default.
  const closed = pomodoroThemeSuggestWithDiagnostics({
    ...withDefault(),
    path: "nowhere.md",
    line: "- [x] Done task ^x",
  });
  assert.equal(closed.suggestion, null);
  // A task_type/theme conflict warns and the canonical spelling wins.
  const conflicted = pomodoroThemeSuggestWithDiagnostics({
    ...withDefault(),
    path: "both.md",
    line: "- [ ] Both defaults ^both",
  });
  assert.equal(conflicted.suggestion.source, "note");
  assert.equal(conflicted.suggestion.theme.key, "build");
  assert.deepEqual(
    conflicted.warnings.map((warning) => [warning.code, warning.path]),
    [["type_default_conflict", "both.md"]],
  );
});

test("themes routing API answers agreement, landing, merge, shed, placement, and relocation", () => {
  const plugin = new LedgerToolsPlugin({});
  plugin.pomodoroThemesCache = {
    report: {
      ...LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
      configured_themes: [
        { key: "build", name: "BUILD" },
        { key: "fix", name: "FIX" },
      ],
    },
  };
  const api = plugin.pomodoroThemesApi();
  assert.deepEqual(api.typeComponentsOf("BUILD + LATER"), [
    { name: "BUILD", key: "build", isType: true },
    { name: "LATER", key: "later", isType: false },
  ]);
  assert.equal(api.typeAgrees("build", "BUILD"), true);
  assert.equal(api.typeAgrees("build", "FIX"), false);
  assert.equal(api.typeAgrees(null, "FIX"), true);
  const sources = {
    vocab: ["BUILD", "CHORE", "FIX", "MEET", "PLAN", "READ", "WRITE"],
    exempt: ["PLAN"],
    inventory: ["LATER"],
  };
  assert.deepEqual(
    api.planRetype({
      effective: { theme: { key: "write", name: "WRITE" } },
      inherited: { theme: { key: "chore", name: "CHORE" } },
      destination: "BUILD + FIX",
      sources,
    }),
    { kind: "set", name: "BUILD", key: "build" },
  );
  assert.deepEqual(
    api.planLanding({
      effective: { theme: { key: "write", name: "WRITE" } },
      inherited: { theme: { key: "chore", name: "CHORE" } },
      destination: "BUILD + FIX",
      sources,
    }),
    { kind: "merge", name: "BUILD + FIX + WRITE" },
  );
  assert.equal(api.mergeNames("BUILD + FIX", ["Fix + READ"]), "BUILD + FIX + READ");
  assert.equal(api.narrowClosed("BUILD + FIX", ["fix"]), "FIX");
  assert.equal(api.shed("BUILD + FIX", ["build", "fix"], ["build"]), "BUILD");
  assert.deepEqual(
    api.agreeEntry({
      name: "FIX",
      open: true,
      children: [{ kind: "live", key: "build", name: "BUILD" }],
      sources,
    }),
    { name: "BUILD", added: ["build"], removed: ["fix"], unrepaired: [] },
  );
  assert.equal(
    api.settleClosed("FIX", [{ key: "build", name: "BUILD" }]),
    "BUILD",
  );
  assert.deepEqual(
    api.planPlacement({
      type: "chore",
      typeName: "CHORE",
      entries: [],
      exempt: ["PLAN"],
    }),
    { kind: "create", name: "CHORE" },
  );
  assert.deepEqual(
    api.planRelocation({
      entries: [{ name: "FIX", open: true, running: false, links: 2 }],
      liveLink: 0,
      type: "build",
      typeName: "BUILD",
      sources,
    }),
    { kind: "createBelow", from: 0, name: "BUILD" },
  );
  assert.deepEqual(
    api.planRelocation({
      entries: [
        { name: "MEET", open: true, running: false, links: 1 },
        { name: "BUILD", open: true, running: false, links: 0 },
      ],
      liveLink: 0,
      type: "build",
      typeName: "BUILD",
      sources,
    }),
    { kind: "moveTo", from: 0, to: 1 },
  );
});

test("effectiveTypeFor runs the suggest cascade for a task line", () => {
  const miniVault = createThemeMiniVault({
    "Task2.md": "---\ntype: [[project]]\nparent: [[job]]\ntheme: BUILD\n---\n",
    "job.md": "---\ntype: [[area]]\ncolor: aqua\ntheme: WRITE\n---\n",
  });
  const plugin = new LedgerToolsPlugin({
    metadataCache: miniVault.metadataCache,
    vault: miniVault.vault,
  });
  plugin.pomodoroThemesCache = {
    report: LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
  };
  plugin.pomodoroThemeHueFor = () => ({ hue: "blue", hue_source: "area", configured: null });
  const api = plugin.pomodoroThemesApi();
  const suggestion = api.effectiveTypeFor({
    path: "Task2.md",
    line: 1,
    text: "- [ ] Plain task ^x",
  });
  assert.equal(suggestion.source, "note");
  assert.equal(suggestion.theme.key, "build");
  const closed = api.effectiveTypeFor({
    path: "Task2.md",
    line: 1,
    text: "- [x] Done [type:: FIX] ^x",
    asIfOpen: true,
  });
  assert.equal(closed.source, "task");
  assert.equal(closed.theme.key, "fix");
});

test("agreeLedgerEntries resolves direct links, settles completed types, and returns text only", async () => {
  const dayPath = "2026/20261105.md";
  const taskText = [
    "- [ ] Build task [type:: BUILD] ^open-build",
    "- [x] Fixed task [type:: FIX] ^closed-fix",
  ].join("\n");
  const ids = {
    "open-build": { position: { start: { line: 0 } } },
    "closed-fix": { position: { start: { line: 1 } } },
  };
  let writes = 0;
  const plugin = new LedgerToolsPlugin({
    metadataCache: {
      getCache: () => ({
        blocks: ids,
        listItems: [
          { position: { start: { line: 0 } }, task: " " },
          { position: { start: { line: 1 } }, task: "x" },
        ],
      }),
    },
    vault: {
      getAbstractFileByPath: (path) => ({ path }),
      cachedRead: async () => taskText,
      modify: async () => { writes += 1; },
    },
    workspace: { getLeavesOfType: () => [] },
  });
  plugin.pomodoroThemeOpenEditorContent = () => null;
  plugin.progressMarkResolveTarget = (target) =>
    target === "Tasks" ? "Tasks.md" : null;
  plugin.taskTypeSources = () => ({
    vocab: ["BUILD", "FIX", "WRITE"],
    exempt: [],
    inventory: [],
  });
  const lookedUp = [];
  plugin.taskTypeEffectiveTypeFor = (request) => {
    lookedUp.push(request);
    const line = request.text.split("\n")[request.line - 1];
    const field = pomodoroThemeTaskFieldState(line);
    return field.state === "set"
      ? { theme: { key: field.key, name: field.value } }
      : null;
  };
  const api = plugin.pomodoroThemesApi();
  const content = [
    "## Pomodoros",
    "- [ ] () — FIX",
    "  - [[Tasks#^open-build]]",
    "- [ ] () — BUILD + FIX",
    "  - 🍅 [[Tasks#^closed-fix]]",
    "  - [[Missing#^unknown]]",
    "## Notes",
    "Body",
  ].join("\r\n");
  const result = await api.agreeLedgerEntries({ path: dayPath, content });
  assert.equal(result.changed, true);
  assert.equal(
    result.content,
    content.replace("- [ ] () — FIX\r\n", "- [ ] () — BUILD\r\n"),
  );
  assert.deepEqual(result.entries, [{
    line: 2,
    before: "FIX",
    after: "BUILD",
    added: ["build"],
    removed: ["fix"],
  }]);
  assert.deepEqual(result.unrepaired, [{
    line: 4,
    entry: "BUILD + FIX",
    code: "unknown_link",
    key: null,
    message: "unresolved link",
  }]);
  assert.ok(lookedUp.length >= 2);
  assert.ok(lookedUp.every((request) => request.asIfOpen === true));
  assert.equal(writes, 0, "agreement returns content without writing the vault");
});

test("ledger type marks include inherited effective task types", () => {
  const dayPath = "2026/20261105.md";
  const content = [
    "## Pomodoros",
    "- [ ] () — FIX",
    "  - [[Task#^inherited]]",
  ].join("\n");
  const plugin = new LedgerToolsPlugin({});
  plugin.ledgerTypeMarksEnabled = true;
  plugin.pomodoroThemeTodayPath = () => dayPath;
  plugin.taskTypeSources = () => ({ vocab: ["BUILD", "FIX"], exempt: [], inventory: [] });
  plugin.ledgerTypeLineTextFor = () => "- [ ] Inherited task ^inherited";
  plugin.taskTagIdentityForLine = () => ({
    type: "BUILD",
    key: "build",
    hue: "blue",
    inherited: true,
  });
  const starts = [0];
  for (let index = 0; index < content.length; index += 1) {
    if (content[index] === "\n") starts.push(index + 1);
  }
  const view = {
    state: {
      field: (field) => field === LIVE_PREVIEW_FIELD
        ? true
        : { file: { path: dayPath } },
      doc: {
        toString: () => content,
        line: (number) => ({ from: starts[number - 1] }),
      },
    },
    visibleRanges: [{ from: 0, to: content.length }],
  };
  const marks = plugin.buildLedgerTypeMarkDecorations(view);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].value.widget.model.type, "BUILD");
  assert.equal(marks[0].value.widget.model.kind, "disagree");
});

test("muted exempt pill is gray while unconfigured stays transparent", () => {
  const cssPath = path.join(
    __dirname,
    "../plugins/bob-ledger-tools/styles.css",
  );
  const css = fs.readFileSync(cssPath, "utf8");
  const mutedRule = ".bob-pomo-theme-colors .bob-pomo-theme-muted:not(.bob-pomo-theme-unconfigured)";
  assert.ok(css.includes(mutedRule), "muted non-unconfigured rule exists");
  assert.ok(
    css.includes("color-mix(in srgb, var(--text-muted) 16%, transparent)"),
    "muted non-unconfigured rule sets a non-transparent color-mix background",
  );
  const unconfiguredRule = ".bob-pomo-theme-colors .bob-pomo-theme-muted.bob-pomo-theme-unconfigured";
  assert.ok(css.includes(unconfiguredRule), "muted+unconfigured rule exists");
  const unconfiguredIndex = css.indexOf(unconfiguredRule);
  const unconfiguredBlock = css.slice(unconfiguredIndex, unconfiguredIndex + 400);
  assert.ok(
    unconfiguredBlock.includes("background-color: transparent"),
    "unconfigured combination stays transparent",
  );
});

const FAKE_BOB = path.join(__dirname, "fixtures/fake-bob.cjs");

async function flushThemesMicrotasks() {
  for (let index = 0; index < 16; index += 1) await Promise.resolve();
}

async function withThemesFakeBob(env, run) {
  const keys = ["FAKE_BOB_STDOUT", "FAKE_BOB_STDERR", "FAKE_BOB_EXIT", "FAKE_BOB_LOG_FILE"];
  const prior = {};
  for (const key of keys) prior[key] = process.env[key];
  for (const key of keys) {
    if (env[key] === undefined) delete process.env[key];
    else process.env[key] = env[key];
  }
  try {
    return await run();
  } finally {
    for (const key of keys) {
      if (prior[key] === undefined) delete process.env[key];
      else process.env[key] = prior[key];
    }
  }
}

function readThemesSpawnLog(logPath) {
  try {
    const text = fs.readFileSync(logPath, "utf8").trim();
    return text ? text.split("\n").map((line) => JSON.parse(line)) : [];
  } catch (error) {
    return [];
  }
}

function makeThemesPersistencePlugin({ desktop = true } = {}) {
  const store = {};
  const plugin = new LedgerToolsPlugin({});
  plugin.pomodoroThemesIsDesktop = () => desktop;
  plugin.apiStatsBobPath = () => ({ path: FAKE_BOB, source: "test" });
  plugin.statsVaultBasePath = () => "/fixture-vault";
  plugin.loadLedgerToolsPluginData = async () => ({ ...store });
  plugin.saveLedgerToolsPluginDataPatch = async (patch) => {
    Object.assign(store, patch);
    return { ...store };
  };
  return { plugin, store };
}

test("type expansion vectors match bob-cli shared fixture", () => {
  if (Array.isArray(fixture.type_expansion)) {
    assert.ok(fixture.type_expansion.length > 0);
    for (const item of fixture.type_expansion) {
      const got = pomodoroThemeResolveExpansion(item.types, item.query);
      assert.equal(got ? got.name : null, item.expected, `type_expansion: ${item.name}`);
    }
  }
  if (Array.isArray(fixture.type_expand)) {
    assert.ok(fixture.type_expand.length > 0);
    for (const item of fixture.type_expand) {
      const configured = pomodoroThemeSanitizeConfiguredEntries(item.configured);
      const got = pomodoroThemeResolveExpansion(configured, item.query);
      assert.deepEqual(got, item.expected ?? null, `type_expand: ${item.name}`);
      if (item.accelerators && configured) {
        for (const [key, expectedAcc] of Object.entries(item.accelerators)) {
          assert.equal(
            pomodoroThemeRowAccelerator({ key }, configured),
            expectedAcc,
            `type_expand accelerator ${item.name}:${key}`,
          );
        }
      }
      if (item.ranges && configured) {
        for (const [key, expectedRange] of Object.entries(item.ranges)) {
          const entry = configured.find((candidate) => candidate.key === key);
          const acc = pomodoroThemeRowAccelerator(entry, configured);
          const range = pomodoroThemeAcceleratorRange(entry ? entry.name : "", acc);
          const tuple = range ? [range.start, range.end] : null;
          assert.deepEqual(tuple, expectedRange, `type_expand range ${item.name}:${key}`);
        }
      }
      if (Array.isArray(item.range_checks)) {
        for (const check of item.range_checks) {
          const range = pomodoroThemeAcceleratorRange(check.text, check.accelerator);
          const tuple = range ? [range.start, range.end] : null;
          assert.deepEqual(tuple, check.expected, `type_expand range_check ${item.name}:${check.text}`);
        }
      }
    }
  }
});

test("type expansion handles 9 live types, claimed letters, redirects, hidden competitors, and reserved tags", () => {
  const liveNine = [
    { name: "BUILD", key: "build", hidden: false, accelerator: null },
    { name: "CHORE", key: "chore", hidden: false, accelerator: "c" },
    { name: "CLEAN", key: "clean", hidden: false, accelerator: "l" },
    { name: "FIX", key: "fix", hidden: false, accelerator: null },
    { name: "MEET", key: "meet", hidden: false, accelerator: null },
    { name: "PLAN", key: "plan", hidden: false, accelerator: null },
    { name: "READ", key: "read", hidden: false, accelerator: null },
    { name: "TEST", key: "test", hidden: false, accelerator: null },
    { name: "WRITE", key: "write", hidden: false, accelerator: null },
  ];
  const expectedSingle = [
    ["b", "build", "BUILD", "prefix", "b", [0, 1]],
    ["c", "chore", "CHORE", "claimed", "c", [0, 1]],
    ["l", "clean", "CLEAN", "claimed", "l", [1, 2]],
    ["f", "fix", "FIX", "prefix", "f", [0, 1]],
    ["m", "meet", "MEET", "prefix", "m", [0, 1]],
    ["p", "plan", "PLAN", "prefix", "p", [0, 1]],
    ["r", "read", "READ", "prefix", "r", [0, 1]],
    ["t", "test", "TEST", "prefix", "t", [0, 1]],
    ["w", "write", "WRITE", "prefix", "w", [0, 1]],
  ];
  for (const [query, key, name, kind, accelerator, expectedTuple] of expectedSingle) {
    assert.deepEqual(
      pomodoroThemeResolveExpansion(liveNine, query),
      { key, name, kind, accelerator },
      `single-letter ${query}`,
    );
    assert.equal(pomodoroThemeRowAccelerator({ key, name }, liveNine), accelerator);
    const range = pomodoroThemeAcceleratorRange(name, accelerator);
    assert.deepEqual([range.start, range.end], expectedTuple);
  }
  for (const [query, key, name, accelerator] of [
    ["cl", "clean", "CLEAN", "l"],
    ["cle", "clean", "CLEAN", "l"],
    ["clean", "clean", "CLEAN", "l"],
    ["ch", "chore", "CHORE", "c"],
    ["cho", "chore", "CHORE", "c"],
  ]) {
    assert.deepEqual(
      pomodoroThemeResolveExpansion(liveNine, query),
      { key, name, kind: "prefix", accelerator },
      `redirect ${query}`,
    );
  }
  // Claimed letter blocks another type from claiming it as shortest prefix.
  const withLearn = [
    ...liveNine,
    { name: "LEARN", key: "learn", hidden: false, accelerator: null },
  ];
  assert.deepEqual(pomodoroThemeResolveExpansion(withLearn, "l"), {
    key: "clean",
    name: "CLEAN",
    kind: "claimed",
    accelerator: "l",
  });
  assert.equal(pomodoroThemeRowAccelerator({ key: "learn" }, withLearn), "le");
  assert.deepEqual(pomodoroThemeResolveExpansion(withLearn, "le"), {
    key: "learn",
    name: "LEARN",
    kind: "prefix",
    accelerator: "le",
  });

  // Hidden competitor blocks sibling prefix uniqueness, never expands, never claims, no accelerator.
  const withHidden = [
    { name: "BOOKS", key: "books", hidden: false, accelerator: null },
    { name: "BOB", key: "bob", hidden: true, accelerator: "b" },
  ];
  assert.equal(pomodoroThemeResolveExpansion(withHidden, "b"), null);
  assert.equal(pomodoroThemeResolveExpansion(withHidden, "bo"), null);
  assert.equal(pomodoroThemeResolveExpansion(withHidden, "bob"), null);
  assert.deepEqual(pomodoroThemeResolveExpansion(withHidden, "boo"), {
    key: "books",
    name: "BOOKS",
    kind: "prefix",
    accelerator: "boo",
  });
  assert.equal(pomodoroThemeRowAccelerator({ key: "books" }, withHidden), "boo");
  assert.equal(pomodoroThemeRowAccelerator({ key: "bob" }, withHidden), null);

  // Duplicate, invalid, and reserved-clock claims fail closed.
  const invalidClaims = [
    { name: "CHORE", key: "chore", hidden: false, accelerator: "c" },
    { name: "CHAT", key: "chat", hidden: false, accelerator: "c" },
    { name: "FIX", key: "fix", hidden: false, accelerator: "z" },
    { name: "WRITE", key: "write", hidden: false, accelerator: "wr" },
    { name: "OPS", key: "ops", hidden: false, accelerator: "o" },
    { name: "UNTIL", key: "until", hidden: false, accelerator: "u" },
  ];
  assert.equal(pomodoroThemeResolveExpansion(invalidClaims, "c"), null);
  assert.equal(pomodoroThemeResolveExpansion(invalidClaims, "ch"), null);
  assert.deepEqual(pomodoroThemeResolveExpansion(invalidClaims, "cho"), {
    key: "chore",
    name: "CHORE",
    kind: "prefix",
    accelerator: "cho",
  });
  assert.deepEqual(pomodoroThemeResolveExpansion(invalidClaims, "cha"), {
    key: "chat",
    name: "CHAT",
    kind: "prefix",
    accelerator: "cha",
  });
  assert.equal(pomodoroThemeRowAccelerator({ key: "fix" }, invalidClaims), "f");
  assert.equal(pomodoroThemeRowAccelerator({ key: "write" }, invalidClaims), "w");
  assert.equal(pomodoroThemeRowAccelerator({ key: "ops" }, invalidClaims), "op");
  assert.equal(pomodoroThemeRowAccelerator({ key: "until" }, invalidClaims), "unti");

  // Reserved clock_tags prefixes and exact agent_tags names.
  for (const prefix of ["o", "of", "off", "on", "offclock", "off-clock", "u", "un", "unt", "untracked"]) {
    assert.equal(pomodoroThemeIsReservedClockPrefix(prefix), true, prefix);
    assert.equal(pomodoroThemeResolveExpansion(invalidClaims, prefix), null, prefix);
  }
  assert.deepEqual(pomodoroThemeResolveExpansion(invalidClaims, "unti"), {
    key: "until",
    name: "UNTIL",
    kind: "prefix",
    accelerator: "unti",
  });
  const withAgents = [
    { name: "AGENT", key: "agent", hidden: false, accelerator: null },
    { name: "AGENT_PLAN", key: "agent_plan", hidden: false, accelerator: null },
    { name: "AGENT_RESEARCH", key: "agent_research", hidden: false, accelerator: null },
    { name: "AGENTS", key: "agents", hidden: false, accelerator: null },
  ];
  for (const name of ["agent", "AGENT", "agent_plan", "agent_research"]) {
    assert.equal(pomodoroThemeIsReservedAgentTypeName(name), true, name);
    assert.equal(pomodoroThemeResolveExpansion(withAgents, name), null, name);
  }
  const agentsOnly = [{ name: "AGENTS", key: "agents", hidden: false, accelerator: null }];
  assert.deepEqual(pomodoroThemeResolveExpansion(agentsOnly, "a"), {
    key: "agents",
    name: "AGENTS",
    kind: "prefix",
    accelerator: "a",
  });
  assert.equal(pomodoroThemeResolveExpansion(agentsOnly, "agent"), null);
  assert.deepEqual(pomodoroThemeResolveExpansion(agentsOnly, "agents"), {
    key: "agents",
    name: "AGENTS",
    kind: "prefix",
    accelerator: "a",
  });

  // Leading # tolerance and invalid query rejections.
  assert.deepEqual(pomodoroThemeResolveExpansion(liveNine, "#l"), {
    key: "clean",
    name: "CLEAN",
    kind: "claimed",
    accelerator: "l",
  });
  assert.deepEqual(pomodoroThemeResolveExpansion(liveNine, "#b"), {
    key: "build",
    name: "BUILD",
    kind: "prefix",
    accelerator: "b",
  });
  for (const rejected of ["", "#", "##l", " l", "l ", "b+f", '"b', "“b", "”b", "b\\"]) {
    assert.equal(pomodoroThemeResolveExpansion(liveNine, rejected), null, `reject ${JSON.stringify(rejected)}`);
  }

  // Empty configured catalog and prefix ambiguity (FIX vs FIXUP).
  assert.equal(pomodoroThemeSanitizeConfiguredEntries([]), null);
  assert.equal(pomodoroThemeResolveExpansion([], "b"), null);
  assert.deepEqual(pomodoroThemeTypeAccelerators([]), {});
  const fixPair = [
    { name: "FIX", key: "fix", hidden: false, accelerator: null },
    { name: "FIXUP", key: "fixup", hidden: false, accelerator: null },
  ];
  assert.equal(pomodoroThemeResolveExpansion(fixPair, "f"), null);
  assert.equal(pomodoroThemeResolveExpansion(fixPair, "fi"), null);
  assert.equal(pomodoroThemeResolveExpansion(fixPair, "fix"), null);
  assert.deepEqual(pomodoroThemeResolveExpansion(fixPair, "fixu"), {
    key: "fixup",
    name: "FIXUP",
    kind: "prefix",
    accelerator: "fixu",
  });
  assert.equal(pomodoroThemeRowAccelerator({ key: "fix" }, fixPair), null);
  assert.equal(pomodoroThemeRowAccelerator({ key: "fixup" }, fixPair), "fixu");
});

test("accelerator range mirrors Swift completionAcceleratorRange", () => {
  assert.deepEqual(pomodoroThemeAcceleratorRange("FIXUP", "fixu"), { start: 0, end: 4 });
  assert.deepEqual(pomodoroThemeAcceleratorRange("CLEAN", "l"), { start: 1, end: 2 });
  assert.deepEqual(pomodoroThemeAcceleratorRange("CLEAN", "L"), { start: 1, end: 2 });
  assert.deepEqual(pomodoroThemeAcceleratorRange("CHORE", "c"), { start: 0, end: 1 });
  assert.deepEqual(pomodoroThemeAcceleratorRange("LEVEL", "l"), { start: 0, end: 1 });
  assert.equal(pomodoroThemeAcceleratorRange("FIX", null), null);
  assert.equal(pomodoroThemeAcceleratorRange("BUILD", "x"), null);
  assert.equal(pomodoroThemeAcceleratorRange("FIXUP", "ixup"), null);
  assert.equal(pomodoroThemeAcceleratorRange("DEEP WORK", "deep-"), null);
  assert.deepEqual(pomodoroThemeAcceleratorRange("DEEP-WORK", "deep-"), { start: 0, end: 5 });
  assert.deepEqual(pomodoroThemeAcceleratorRange("CAFÉ", "café"), { start: 0, end: 4 });
  assert.deepEqual(pomodoroThemeAcceleratorRange("🚀 BUILD", "b"), { start: 2, end: 3 });
});

test("theme decode preserves valid lowercase accelerator and ignores malformed or missing ones", () => {
  const decoded = pomodoroThemesDecodeReport(
    JSON.stringify({
      schema_version: 1,
      configured_themes: [
        { key: "chore", name: "CHORE", color: "blue" },
        { key: "clean", name: "CLEAN", color: "orange" },
        { key: "fix", name: "FIX", color: "red" },
        { key: "build", name: "BUILD", color: "yellow" },
      ],
      themes: [
        { key: "chore", name: "CHORE", configured: true, accelerator: "C" },
        { key: "clean", name: "CLEAN", configured: true, accelerator: "l" },
        { key: "fix", name: "FIX", configured: true, accelerator: "bad" },
        { key: "build", name: "BUILD", configured: true, accelerator: 7 },
        { key: "read", name: "READ", configured: false },
      ],
    }),
    "",
  );
  assert.equal(decoded.ok, true);
  assert.equal(decoded.report.themes[0].accelerator, "c");
  assert.equal(decoded.report.themes[1].accelerator, "l");
  assert.equal(Object.hasOwn(decoded.report.themes[2], "accelerator"), false);
  assert.equal(Object.hasOwn(decoded.report.themes[3], "accelerator"), false);
  assert.equal(Object.hasOwn(decoded.report.themes[4], "accelerator"), false);
});

test("themes persistence saves on fetch, warms cold start before bob spawns, and ignores unknown schema", async () => {
  const sampleReport = {
    schema_version: 1,
    today: "2026-12-18",
    window_days: 90,
    counts: { configured: 3, known: 3, listed: 3, today: 0, hidden: 0 },
    configured_themes: [
      { key: "build", name: "BUILD", color: "yellow" },
      { key: "chore", name: "CHORE", color: "blue" },
      { key: "clean", name: "CLEAN", color: "orange" },
    ],
    themes: [
      { key: "build", name: "BUILD", hue: "yellow", hue_source: "config", configured: true, hidden: false },
      { key: "chore", name: "CHORE", hue: "blue", hue_source: "config", configured: true, hidden: false, accelerator: "c" },
      { key: "clean", name: "CLEAN", hue: "orange", hue_source: "config", configured: true, hidden: false, accelerator: "l" },
    ],
    hints: [],
    renamed_reappeared: [],
    warnings: [],
  };

  // Live fetch persists under `pomodoroThemes`, and snapshot returns ListReport directly.
  const { plugin, store } = makeThemesPersistencePlugin({ desktop: true });
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "themes-persist-"));
  const logPath = path.join(tempDir, "fake-bob.jsonl");
  try {
    await withThemesFakeBob({ FAKE_BOB_STDOUT: JSON.stringify(sampleReport), FAKE_BOB_LOG_FILE: logPath }, async () => {
      const result = await plugin.apiThemesFetch();
      assert.equal(result.error, null);
      assert.equal(result.stale, false);
      assert.equal(result.report.themes[1].accelerator, "c");
      await flushThemesMicrotasks();
    });
    assert.equal(readThemesSpawnLog(logPath).length, 1);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
  assert.equal(store[POMODORO_THEMES_PLUGIN_DATA_KEY].report.themes[2].accelerator, "l");
  assert.ok(Number.isFinite(store[POMODORO_THEMES_PLUGIN_DATA_KEY].fetchedAt));
  assert.equal(plugin.apiThemesSnapshot().schema_version, 1);
  assert.equal(Array.isArray(plugin.apiThemesSnapshot().configured_themes), true);
  assert.equal(Object.hasOwn(plugin.apiThemesSnapshot(), "source"), false);

  // Cold start restores persisted snapshot before bob spawns and notifies `persisted`.
  const cold = makeThemesPersistencePlugin({ desktop: true });
  cold.store[POMODORO_THEMES_PLUGIN_DATA_KEY] = store[POMODORO_THEMES_PLUGIN_DATA_KEY];
  const seen = [];
  const unsubscribe = cold.plugin.onThemesChange((report, reason) => {
    seen.push({ reason, count: report.configured_themes ? report.configured_themes.length : 0 });
  });
  try {
    assert.deepEqual(cold.plugin.apiThemesSnapshot().themes, []);
    await flushThemesMicrotasks();
    assert.deepEqual(seen, [{ reason: "persisted", count: 3 }]);
    const restored = cold.plugin.apiThemesSnapshot();
    assert.equal(restored.themes[1].accelerator, "c");
    const api = cold.plugin.pomodoroThemesApi();
    assert.deepEqual(api.resolveTypeExpansion("l"), {
      key: "clean",
      name: "CLEAN",
      kind: "claimed",
      accelerator: "l",
    });
  } finally {
    unsubscribe();
  }

  // Mobile and fetch failures fall back to persisted snapshot when no live cache exists.
  const mobile = makeThemesPersistencePlugin({ desktop: false });
  mobile.store[POMODORO_THEMES_PLUGIN_DATA_KEY] = store[POMODORO_THEMES_PLUGIN_DATA_KEY];
  const mobileFetch = await mobile.plugin.apiThemesFetch();
  assert.equal(mobileFetch.error.code, "unavailable");
  assert.equal(mobileFetch.report.themes[2].accelerator, "l");

  const failedDesktop = makeThemesPersistencePlugin({ desktop: true });
  failedDesktop.store[POMODORO_THEMES_PLUGIN_DATA_KEY] = store[POMODORO_THEMES_PLUGIN_DATA_KEY];
  await withThemesFakeBob({ FAKE_BOB_STDOUT: "not-json", FAKE_BOB_EXIT: 1 }, async () => {
    const failed = await failedDesktop.plugin.apiThemesFetch();
    assert.equal(failed.error.code, "bad-json");
    assert.equal(failed.report.themes[1].accelerator, "c");
  });

  // Unknown persisted schema_version is ignored safely without poisoning restore.
  const badSchema = makeThemesPersistencePlugin({ desktop: true });
  badSchema.store[POMODORO_THEMES_PLUGIN_DATA_KEY] = {
    report: { schema_version: 999, themes: [{ key: "bad", name: "BAD" }] },
    fetchedAt: 1,
  };
  assert.equal(await badSchema.plugin.pomodoroThemesRestorePersisted(), null);
  assert.deepEqual(badSchema.plugin.apiThemesSnapshot().themes, []);

  // Late background restore never overwrites an already-populated live cache.
  const race = makeThemesPersistencePlugin({ desktop: true });
  let resolveSlowLoad = null;
  race.plugin.loadLedgerToolsPluginData = () =>
    new Promise((resolve) => {
      resolveSlowLoad = resolve;
    });
  const liveReport = {
    ...sampleReport,
    today: "2026-12-19",
  };
  assert.deepEqual(race.plugin.apiThemesSnapshot().themes, []);
  race.plugin.pomodoroThemesCache = { report: liveReport, fetchedAt: Date.now() };
  const raceNotifications = [];
  race.plugin.onThemesChange((_report, reason) => raceNotifications.push(reason));
  resolveSlowLoad({ [POMODORO_THEMES_PLUGIN_DATA_KEY]: store[POMODORO_THEMES_PLUGIN_DATA_KEY] });
  await flushThemesMicrotasks();
  assert.equal(race.plugin.apiThemesSnapshot().today, "2026-12-19");
  assert.deepEqual(raceNotifications, []);
});

test("api.themes expansion helpers handle journal hidden overrides and unconfigured vaults", () => {
  const { plugin } = makeThemesPersistencePlugin({ desktop: true });
  const api = plugin.pomodoroThemesApi();
  for (const member of ["typeAccelerators", "resolveTypeExpansion", "acceleratorRange"]) {
    assert.equal(typeof api[member], "function", `themes.${member} is exposed`);
  }

  // Unconfigured vault returns empty map / null safely.
  assert.deepEqual(api.typeAccelerators(), {});
  assert.equal(api.resolveTypeExpansion("b"), null);
  assert.deepEqual(api.acceleratorRange("CLEAN", "l"), { start: 1, end: 2 });

  // Configured vault with journal hidden override suppresses hidden type's claim and competes on prefixes.
  plugin.pomodoroThemesCache = {
    report: {
      ...LedgerToolsPlugin.helpers.pomodoroThemesEmptyReport(),
      configured_themes: [
        { key: "build", name: "BUILD", color: "yellow" },
        { key: "books", name: "BOOKS", color: "aqua" },
        { key: "bob", name: "BOB", color: "magenta" },
        { key: "chore", name: "CHORE", color: "blue" },
        { key: "clean", name: "CLEAN", color: "orange" },
      ],
      themes: [
        { key: "build", name: "BUILD", configured: true, hidden: false },
        { key: "books", name: "BOOKS", configured: true, hidden: false },
        { key: "bob", name: "BOB", configured: true, hidden: false, accelerator: "b" },
        { key: "chore", name: "CHORE", configured: true, hidden: false, accelerator: "c" },
        { key: "clean", name: "CLEAN", configured: true, hidden: false, accelerator: "l" },
      ],
    },
    fetchedAt: Date.now(),
  };
  plugin.pomodoroThemesJournalFold = {
    byKey: {
      bob: { hidden: true, pin: null },
    },
  };
  const accMap = api.typeAccelerators();
  assert.equal(accMap.bob, undefined);
  assert.deepEqual(accMap.chore, { key: "chore", name: "CHORE", accelerator: "c", claimed: true });
  assert.deepEqual(accMap.clean, { key: "clean", name: "CLEAN", accelerator: "l", claimed: true });
  assert.deepEqual(accMap.build, { key: "build", name: "BUILD", accelerator: "bu", claimed: false });
  assert.deepEqual(accMap.books, { key: "books", name: "BOOKS", accelerator: "boo", claimed: false });
  assert.equal(api.resolveTypeExpansion("b"), null);
  assert.equal(api.resolveTypeExpansion("bo"), null);
  assert.equal(api.resolveTypeExpansion("bob"), null);
  assert.deepEqual(api.resolveTypeExpansion("boo"), {
    key: "books",
    name: "BOOKS",
    kind: "prefix",
    accelerator: "boo",
  });
  assert.deepEqual(api.resolveTypeExpansion("#l"), {
    key: "clean",
    name: "CLEAN",
    kind: "claimed",
    accelerator: "l",
  });
});
