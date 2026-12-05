const test = require("node:test");
const assert = require("node:assert/strict");

const { helpers, NavigationHotkeysPlugin } = require("./navigation-hotkeys-harness.cjs");

test("fallback yields to tasks, links, dependencies, counts, and direct stages", () => {
  const base = {
    countExplicit: false, hasTaskSession: false,
    initialProperty: null, initialTaskCardRow: null, directStage: false,
    reopenBlocks: false, reopenLinks: false, reopenLinkedFrom: false,
    isTask: false, isLink: false, hasDependencyEntry: false,
  };
  assert.deepEqual(helpers.albumSchemaFallbackGate(base), { attempt: true, reason: "album-fallback" });
  // A real task row in an album keeps the Task Card.
  assert.equal(helpers.albumSchemaFallbackGate({ ...base, isTask: true }).attempt, false);
  // A dedicated Task Link row keeps the link picker.
  assert.equal(helpers.albumSchemaFallbackGate({ ...base, isLink: true }).attempt, false);
  // Managed dependency/relation child lines keep their existing stages.
  assert.equal(helpers.albumSchemaFallbackGate({ ...base, hasDependencyEntry: true }).attempt, false);
  // Counted sessions preserve counts and never fall back.
  assert.equal(helpers.albumSchemaFallbackGate({ ...base, countExplicit: true }).attempt, false);
  assert.equal(helpers.albumSchemaFallbackGate({ ...base, hasTaskSession: true }).attempt, false);
  // Direct and reopened stages never fall back.
  for (const options of [
    { initialProperty: "dependsOn" },
    { initialTaskCardRow: "depends-on" },
    { directStage: true },
    { reopenBlocks: true },
    { reopenLinks: true },
    { reopenLinkedFrom: true },
  ]) {
    assert.equal(helpers.albumSchemaFallbackGate({ ...base, ...options }).attempt, false, JSON.stringify(options));
  }
});

test("fallback is available on any unclaimed row; direct target resolution stays album-only", () => {
  const base = {
    countExplicit: false, hasTaskSession: false,
    initialProperty: null, initialTaskCardRow: null, directStage: false,
    reopenBlocks: false, reopenLinks: false, reopenLinkedFrom: false,
    isTask: false, isLink: false, hasDependencyEntry: false,
  };
  assert.equal(helpers.albumSchemaFallbackGate(base).attempt, true);
  assert.equal(helpers.albumSchemaFallbackGate({ ...base, isBullet: false }).attempt, true);
});

test("Task Card command routes a title row to the direct album Schema Card", () => {
  const plugin = new NavigationHotkeysPlugin();
  const opens = [];
  const ledger = {
    albumHeaderDesktop: () => true,
    albumSchemaEntryTargetForFile: (filePath) => ({
      ok: true, kind: filePath === "eat.md" ? "album" : "record", albumPath: "eat.md",
    }),
    openAlbumSchemaEntry: (options) => { opens.push(options); return { ok: true }; },
  };
  const editor = {
    getValue: () => "# Eat\n\n- [ ] task",
    getLine: (line) => ["# Eat", "", "- [ ] task"][line] ?? null,
    getCursor: () => ({ line: 0, ch: 2 }),
  };
  plugin.app = { plugins: { plugins: { "bob-ledger-tools": ledger } } };
  plugin.getActiveMarkdownView = () => ({ editor, file: { path: "eat.md" } });

  assert.equal(plugin.openBulletPropertyPicker(editor), true);
  assert.deepEqual(opens, [{ filePath: "eat.md" }]);
});

test("Task Card command routes a record row to the Record Card", () => {
  const plugin = new NavigationHotkeysPlugin();
  const opens = [];
  const schemaOpens = [];
  const ledger = {
    albumHeaderDesktop: () => true,
    albumSchemaEntryTargetForFile: () => ({ ok: true, kind: "record-parent", albumPath: "eat.md" }),
    openAlbumSchemaEntry: (options) => { schemaOpens.push(options); return { ok: true }; },
    openRecordCard: (options) => { opens.push(options); return { ok: true }; },
  };
  const editor = {
    getValue: () => "# Nagi\n",
    getLine: (line) => ["# Nagi"][line] ?? null,
    getCursor: () => ({ line: 0, ch: 2 }),
  };
  plugin.app = { plugins: { plugins: { "bob-ledger-tools": ledger } } };
  plugin.getActiveMarkdownView = () => ({ editor, file: { path: "eat/nagi.md" } });

  assert.equal(plugin.openBulletPropertyPicker(editor), true);
  assert.deepEqual(opens, [{ filePath: "eat/nagi.md" }]);
  assert.equal(schemaOpens.length, 0);
});

test("record rows fall through when the ledger exposes no Record Card", () => {
  const plugin = new NavigationHotkeysPlugin();
  const ledger = {
    albumHeaderDesktop: () => true,
    albumSchemaEntryTargetForFile: () => ({ ok: true, kind: "record-parent", albumPath: "eat.md" }),
    openAlbumSchemaEntry: () => ({ ok: true }),
  };
  plugin.app = { plugins: { plugins: { "bob-ledger-tools": ledger } } };
  plugin.getActiveMarkdownView = () => ({ file: { path: "eat/nagi.md" } });

  const result = plugin.albumSchemaFallbackForCursor(
    null, "# Nagi\n", { line: 0, ch: 2 }, "# Nagi", {},
  );
  assert.deepEqual(result, { handled: false, reason: "not-direct-album" });
});

test("a track routes to the album Schema Card at its field, never the bullet picker", () => {
  const plugin = new NavigationHotkeysPlugin();
  const opens = [];
  const ledger = {
    albumHeaderDesktop: () => true,
    albumSchemaEntryTargetForFile: () => ({ ok: true, kind: "track", albumPath: "eat.md" }),
    openAlbumSchemaEntry: (options) => { opens.push(options); return { ok: true }; },
  };
  const trackFile = { path: "eat/tracks/status/liked.md" };
  plugin.app = {
    plugins: { plugins: { "bob-ledger-tools": ledger } },
    vault: { getAbstractFileByPath: (path) => (path === trackFile.path ? trackFile : null) },
    metadataCache: { getFileCache: (file) => (file === trackFile ? { frontmatter: { track_field: "status" } } : null) },
  };
  plugin.getActiveMarkdownView = () => ({ file: { path: trackFile.path } });

  const result = plugin.albumSchemaFallbackForCursor(null, "", { line: 0, ch: 0 }, "", {});
  assert.deepEqual(result, { handled: true, reason: "track-fallback", albumPath: "eat.md" });
  assert.deepEqual(opens, [{ filePath: "eat/tracks/status/liked.md", field: "status", value: "liked" }]);
});

test("a track with a description key still opens the Schema Card at its choice", () => {
  const plugin = new NavigationHotkeysPlugin();
  const opens = [];
  const ledger = {
    albumHeaderDesktop: () => true,
    albumSchemaEntryTargetForFile: () => ({ ok: true, kind: "track", albumPath: "eat.md" }),
    openAlbumSchemaEntry: (options) => { opens.push(options); return { ok: true }; },
  };
  const trackFile = { path: "eat/tracks/status/liked.md" };
  plugin.app = {
    plugins: { plugins: { "bob-ledger-tools": ledger } },
    vault: { getAbstractFileByPath: (path) => (path === trackFile.path ? trackFile : null) },
    metadataCache: {
      getFileCache: (file) => (file === trackFile ? {
        frontmatter: {
          track_field: "status",
          track_value: "liked",
          description: { label: "not a string" },
          summary: "We've eaten here and would happily go back.",
        },
      } : null),
    },
  };
  plugin.getActiveMarkdownView = () => ({ file: { path: trackFile.path } });

  const result = plugin.albumSchemaFallbackForCursor(null, "", { line: 0, ch: 0 }, "", {});
  assert.deepEqual(result, { handled: true, reason: "track-fallback", albumPath: "eat.md" });
  assert.deepEqual(opens, [{
    filePath: "eat/tracks/status/liked.md", field: "status", value: "liked",
  }]);
});

test("a nested subtrack without cached frontmatter falls back to its path field", () => {
  const plugin = new NavigationHotkeysPlugin();
  const opens = [];
  const ledger = {
    albumHeaderDesktop: () => true,
    albumSchemaEntryTargetForFile: () => ({ ok: true, kind: "track", albumPath: "eat.md" }),
    openAlbumSchemaEntry: (options) => { opens.push(options); return { ok: true }; },
  };
  plugin.app = {
    plugins: { plugins: { "bob-ledger-tools": ledger } },
    vault: { getAbstractFileByPath: () => null },
    metadataCache: { getFileCache: () => null },
  };
  plugin.getActiveMarkdownView = () => ({ file: { path: "eat/tracks/section/what/macros.md" } });

  const result = plugin.albumSchemaFallbackForCursor(null, "", { line: 0, ch: 0 }, "", {});
  assert.deepEqual(result, { handled: true, reason: "track-fallback", albumPath: "eat.md" });
  assert.deepEqual(opens, [{
    filePath: "eat/tracks/section/what/macros.md", field: "section", value: "macros",
  }]);
});

test("a track without cached frontmatter falls back to its path field", () => {
  const plugin = new NavigationHotkeysPlugin();
  const opens = [];
  const ledger = {
    albumHeaderDesktop: () => true,
    albumSchemaEntryTargetForFile: () => ({ ok: true, kind: "track", albumPath: "eat.md" }),
    openAlbumSchemaEntry: (options) => { opens.push(options); return { ok: true }; },
  };
  plugin.app = {
    plugins: { plugins: { "bob-ledger-tools": ledger } },
    vault: { getAbstractFileByPath: () => null },
    metadataCache: { getFileCache: () => null },
  };
  plugin.getActiveMarkdownView = () => ({ file: { path: "eat/tracks/category/coffee.md" } });

  const result = plugin.albumSchemaFallbackForCursor(null, "", { line: 0, ch: 0 }, "", {});
  assert.deepEqual(result, { handled: true, reason: "track-fallback", albumPath: "eat.md" });
  assert.deepEqual(opens, [{
    filePath: "eat/tracks/category/coffee.md", field: "category", value: "coffee",
  }]);
});
