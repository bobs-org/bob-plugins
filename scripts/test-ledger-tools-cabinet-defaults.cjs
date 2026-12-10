"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownView: class {}, Modal: class {}, Notice: class {}, Plugin: class {},
    Platform: { isDesktopApp: true }, normalizePath: (value) => value, parseYaml: () => ({}),
  };
  if (request === "@codemirror/state") return {};
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

function stubFs({ text = "", stat = { mtimeMs: 1, size: 10 }, readError = null } = {}) {
  return {
    readFileSync: () => {
      if (readError) {
        const error = new Error(readError.message || "read failed");
        error.code = readError.code;
        throw error;
      }
      return text;
    },
    statSync: () => ({ ...stat }),
  };
}

function optsFor({ parsed, parseError = false, fsOptions = {}, platform = undefined, configPath = "/tmp/bob-test/config.yml" } = {}) {
  const fsModule = stubFs(fsOptions);
  const parseYaml = parseError
    ? () => { throw new Error("yaml boom"); }
    : () => parsed;
  return { fsModule, parseYaml, configPath, Platform: platform };
}

test("missing file, mobile, non-mapping block, and parse error all give closed everywhere", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const missing = optsFor({ parsed: {}, fsOptions: { readError: { code: "ENOENT", message: "missing" } }, configPath: "/tmp/bob-test/missing.yml" });
  assert.equal(H.loadPropertyCardCabinetDefaults(missing).rules && true, true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", missing), false);
  assert.equal(H.propertyCardCabinetDefaultOpen("notebooks", { species: "album", ...missing }), false);

  H.resetPropertyCardCabinetDefaultsCache();
  const mobile = optsFor({ parsed: { cabinets: { all: { all: "open" } } }, platform: { isDesktopApp: false }, configPath: "/tmp/bob-test/mobile.yml" });
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", mobile), false);

  H.resetPropertyCardCabinetDefaultsCache();
  const nonMapping = optsFor({ parsed: { cabinets: "oops" }, configPath: "/tmp/bob-test/nonmapping.yml" });
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", nonMapping), false);

  H.resetPropertyCardCabinetDefaultsCache();
  const parseFail = optsFor({ parsed: null, parseError: true, configPath: "/tmp/bob-test/parsefail.yml" });
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", parseFail), false);

  H.resetPropertyCardCabinetDefaultsCache();
  const absent = optsFor({ parsed: {}, configPath: "/tmp/bob-test/absent.yml" });
  for (const kind of ["areas", "projects", "notebooks", "albums", "prose", "tracks", "outline", "branches", "schema", "setup", "properties"]) {
    assert.equal(H.propertyCardCabinetDefaultOpen(kind, { ...absent }), false, `${kind} closed with no config`);
  }
});

test("root Branches accepts its own default while remaining outside all defaults unless named", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const root = optsFor({
    parsed: { cabinets: { root: { branches: "open" } } },
    configPath: "/tmp/root-branches/config.yml",
  });
  assert.equal(H.propertyCardCabinetConfiguredOpen("root", "branches", root), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("area", "branches", root), false);

  H.resetPropertyCardCabinetDefaultsCache();
  const all = optsFor({
    parsed: { cabinets: { all: { branches: "open" } } },
    configPath: "/tmp/all-branches/config.yml",
  });
  assert.equal(H.propertyCardCabinetConfiguredOpen("root", "branches", all), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("project", "branches", all), true,
    "the existing all card-type semantics still apply");
});

test("each precedence rung wins in order", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const parsed = {
    cabinets: {
      all: { all: "open" },
      album: { all: "closed", schema: "open" },
    },
  };
  const injected = optsFor({ parsed, configPath: "/tmp/prec/config.yml" });
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", injected), true, "(type, cabinet) beats (type, all)");
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "notebooks", injected), false, "(type, all) beats (all, all)");

  H.resetPropertyCardCabinetDefaultsCache();
  const parsed2 = { cabinets: { all: { all: "closed", schema: "open" } } };
  const injected2 = optsFor({ parsed: parsed2, configPath: "/tmp/prec2/config.yml" });
  assert.equal(H.propertyCardCabinetConfiguredOpen("bank", "schema", injected2), true, "(all, cabinet) beats (all, all)");
  assert.equal(H.propertyCardCabinetConfiguredOpen("bank", "notebooks", injected2), false);

  H.resetPropertyCardCabinetDefaultsCache();
  const parsed3 = { cabinets: { album: { schema: "open" } } };
  const injected3 = optsFor({ parsed: parsed3, configPath: "/tmp/prec3/config.yml" });
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", injected3), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("bank", "schema", injected3), false, "unlisted type stays closed");
});

test("open_up_to rules use inclusive positive counts and expose frozen winning descriptors", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const injected = optsFor({
    parsed: { cabinets: { all: { areas: { open_up_to: 3 } } } },
    configPath: "/tmp/up-to/config.yml",
  });
  const rule = H.propertyCardCabinetConfiguredRule("area", "areas", injected);
  assert.deepEqual(rule, { type: "upTo", max: 3 });
  assert.equal(Object.isFrozen(rule), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("area", "areas", injected), false, "unknown count is closed");
  for (const [count, expected] of [[0, false], [1, true], [3, true], [4, false]]) {
    assert.equal(H.propertyCardCabinetConfiguredOpen("area", "areas", { ...injected, count }), expected, `count ${count}`);
  }

  H.resetPropertyCardCabinetDefaultsCache();
  const never = optsFor({
    parsed: { cabinets: { area: { areas: { open_up_to: 0 } } } },
    configPath: "/tmp/up-to-zero/config.yml",
  });
  assert.deepEqual(H.propertyCardCabinetConfiguredRule("area", "areas", never), { type: "upTo", max: 0 });
  assert.equal(H.propertyCardCabinetConfiguredOpen("area", "areas", { ...never, count: 1 }), false);
});

test("a matched threshold is final and wins by the existing precedence", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const injected = optsFor({
    parsed: { cabinets: { all: { notebooks: "open" }, album: { all: { open_up_to: 2 } } } },
    configPath: "/tmp/up-to-precedence/config.yml",
  });
  assert.deepEqual(H.propertyCardCabinetConfiguredRule("album", "notebooks", injected), { type: "upTo", max: 2 });
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "notebooks", { ...injected, count: 2 }), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "notebooks", { ...injected, count: 3 }), false,
    "a failed type-wide threshold does not fall through to all.notebooks: open");
  assert.equal(H.propertyCardCabinetConfiguredOpen("bank", "notebooks", { ...injected, count: 1 }), true,
    "the broader rule still applies when no more-specific rule matches");
});

test("Track Card Outline and Tracks ignore broad rules and open only by a direct track rule", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const broad = optsFor({
    parsed: { cabinets: { all: { outline: { open_up_to: 5 }, tracks: "open", all: "open" } } },
    configPath: "/tmp/track-broad/config.yml",
  });
  for (const kind of ["outline", "tracks"]) {
    assert.equal(H.propertyCardCabinetConfiguredRule("track", kind, { ...broad, count: 3 }), null,
      `${kind} has no Track Card rule when only broad rules exist`);
    assert.equal(H.propertyCardCabinetConfiguredOpen("track", kind, { ...broad, count: 3 }), false,
      `${kind} ignores broad all rules on Track Card`);
    assert.equal(H.propertyCardCabinetIsOpen(`Track Card/${kind}.md`, kind, {
      ...broad, species: "track", count: 3,
    }), false, `${kind} state defaults ignore broad all rules on Track Card`);
    assert.equal(H.propertyCardCabinetConfiguredOpen("album", kind, { ...broad, count: 3 }), true,
      `${kind} keeps broad rules on other card kinds`);
  }

  H.resetPropertyCardCabinetDefaultsCache();
  const direct = optsFor({
    parsed: { cabinets: { track: { records: "open", tracks: { open_up_to: 5 } } } },
    configPath: "/tmp/track-direct/config.yml",
  });
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "records", direct), true,
    "the legacy records spelling opens the track Outline");
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "outline", direct), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "tracks", { ...direct, count: 5 }), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "tracks", { ...direct, count: 6 }), false);
  assert.equal(H.propertyCardCabinetIsOpen("Track Card/direct-records.md", "outline", {
    ...direct, species: "track", count: 3,
  }), true, "explicit Track Card Outline rule opens in state" );
  assert.equal(H.propertyCardCabinetIsOpen("Track Card/direct-tracks.md", "tracks", {
    ...direct, species: "track", count: 5,
  }), true, "explicit Track Card Tracks threshold opens in state" );
  assert.equal(H.propertyCardCabinetIsOpen("Track Card/direct-tracks-over.md", "tracks", {
    ...direct, species: "track", count: 6,
  }), false, "explicit Track Card Tracks threshold stays closed over its maximum" );
});

test("Track Card Tracks opens at a 29-track field count and stays closed at 30", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const fieldRule = optsFor({
    parsed: { cabinets: { track: { tracks: { open_up_to: 29 } } } },
    configPath: "/tmp/track-field-29/config.yml",
  });
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "tracks", { ...fieldRule, count: 29 }), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "tracks", { ...fieldRule, count: 30 }), false);
  assert.equal(H.propertyCardCabinetIsOpen("Track Card/field-29.md", "tracks", {
    ...fieldRule, species: "track", count: 29,
  }), true, "a 29-track field opens on first paint");
  assert.equal(H.propertyCardCabinetIsOpen("Track Card/field-30.md", "tracks", {
    ...fieldRule, species: "track", count: 30,
  }), false, "a 30-track field stays closed on first paint");
});

test("Track Card Outline opens at ten records and stays closed at eleven", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const outlineRule = optsFor({
    parsed: { cabinets: { track: { outline: { open_up_to: 10 }, tracks: { open_up_to: 29 } } } },
    configPath: "/tmp/track-outline-10/config.yml",
  });
  assert.deepEqual(
    H.propertyCardCabinetConfiguredRule("track", "outline", outlineRule),
    { type: "upTo", max: 10 },
  );
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "outline", { ...outlineRule, count: 1 }), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "outline", { ...outlineRule, count: 10 }), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "outline", { ...outlineRule, count: 11 }), false);
  assert.equal(H.propertyCardCabinetConfiguredOpen("track", "outline", { ...outlineRule, count: 0 }), false);
  assert.equal(H.propertyCardCabinetIsOpen("Track Card/outline-10.md", "outline", {
    ...outlineRule, species: "track", count: 10,
  }), true, "a 10-record Outline opens on first paint");
  assert.equal(H.propertyCardCabinetIsOpen("Track Card/outline-11.md", "outline", {
    ...outlineRule, species: "track", count: 11,
  }), false, "an 11-record Outline stays closed on first paint");
  assert.equal(H.propertyCardCabinetIsOpen("Track Card/tracks-29.md", "tracks", {
    ...outlineRule, species: "track", count: 29,
  }), true, "the Tracks rule beside it still opens at 29");
  assert.equal(H.propertyCardCabinetIsOpen("Track Card/tracks-30.md", "tracks", {
    ...outlineRule, species: "track", count: 30,
  }), false, "the Tracks rule beside it still stays closed at 30");
});

test("thresholds on fold-owned and foot kinds stay closed without a count", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const injected = optsFor({
    parsed: { cabinets: { all: { all: { open_up_to: 5 } } } },
    configPath: "/tmp/up-to-countless/config.yml",
  });
  for (const kind of ["outline", "schema", "setup", "properties"]) {
    assert.equal(H.propertyCardCabinetConfiguredOpen("prose", kind, injected), false, `${kind} has no count`);
    assert.equal(H.propertyCardCabinetDefaultOpen(kind, { ...injected, species: "prose" }), false, `${kind} default stays closed`);
  }
  assert.equal(H.propertyCardCabinetIsOpen("Articles/example.md", "outline", { ...injected, species: "prose" }), false);
});

test("article is an alias of prose with trim and case-insensitive values", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const injected = optsFor({
    parsed: { cabinets: { article: { outline: "  OPEN " } } },
    configPath: "/tmp/alias/config.yml",
  });
  assert.equal(H.propertyCardCabinetConfiguredOpen("prose", "outline", injected), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("article", "outline", injected), true);

  H.resetPropertyCardCabinetDefaultsCache();
  const mixed = optsFor({
    parsed: { cabinets: { album: { schema: "  Closed " } } },
    configPath: "/tmp/case/config.yml",
  });
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", mixed), false);
  assert.equal(H.propertyCardCabinetConfiguredOpen("ALBUM", "SCHEMA", mixed), false);
});

test("a bad key or value is ignored on its own while siblings still apply, with one warning per fingerprint", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => { warnings.push(args.join(" ")); };
  try {
    const injected = optsFor({
      parsed: { cabinets: { album: { schma: "open", schema: "open" }, bogus: { schema: "open" } } },
      configPath: "/tmp/warn/config.yml",
    });
    assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", injected), true, "sibling still applies");
    assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schma", injected), false);
    assert.equal(warnings.length, 1, "one warning per fingerprint");
    assert.match(warnings[0], /cabinets\.album\.schma/);
    assert.match(warnings[0], /cabinets\.bogus/);
    const second = H.loadPropertyCardCabinetDefaults(injected);
    assert.equal(warnings.length, 1, "second read with same fingerprint does not warn again");
    assert.ok(second.warnings.length >= 2);
  } finally {
    console.warn = originalWarn;
  }
});

test("invalid threshold shapes and values drop only their own entries", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => { warnings.push(args.join(" ")); };
  try {
    const injected = optsFor({
      parsed: { cabinets: { album: {
        schema: 5,
        areas: { open_up_to: -1 },
        projects: { open_up_to: 1.5 },
        notebooks: { open_up_to: "5" },
        albums: { open_up_to: 2, extra: true },
        records: { limit: 2 },
        setup: " open ",
        outline: { open_up_to: 0 },
      } } },
      configPath: "/tmp/up-to-invalid/config.yml",
    });
    assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", { ...injected, count: 1 }), false);
    for (const kind of ["areas", "projects", "notebooks", "albums"]) {
      assert.equal(H.propertyCardCabinetConfiguredRule("album", kind, injected), null, `${kind} was dropped`);
    }
    assert.deepEqual(H.propertyCardCabinetConfiguredRule("album", "outline", injected), { type: "upTo", max: 0 });
    assert.deepEqual(H.propertyCardCabinetConfiguredRule("album", "records", injected), { type: "upTo", max: 0 },
      "the invalid legacy spelling is dropped but the canonical outline key still applies");
    assert.equal(H.propertyCardCabinetConfiguredOpen("album", "setup", injected), true, "valid sibling still applies");
    assert.equal(H.propertyCardCabinetConfiguredOpen("album", "outline", { ...injected, count: 1 }), false, "zero is valid and never opens");
    assert.equal(warnings.length, 1);
    for (const path of ["schema", "areas", "projects", "notebooks", "albums", "records"]) {
      assert.match(warnings[0], new RegExp(`cabinets\\.album\\.${path}`));
    }
  } finally {
    console.warn = originalWarn;
  }
});

test("the stat cache refreshes on an mtime or size change", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  let stat = { mtimeMs: 1, size: 10 };
  let parsed = { cabinets: { album: { schema: "open" } } };
  const fsModule = {
    readFileSync: () => "dummy",
    statSync: () => ({ ...stat }),
  };
  const parseYaml = () => parsed;
  const injected = { fsModule, parseYaml, configPath: "/tmp/stat/config.yml" };
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", injected), true);
  parsed = { cabinets: { album: { schema: "closed" } } };
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", injected), true, "cached until stat changes");
  stat = { mtimeMs: 2, size: 10 };
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", injected), false, "mtime change re-reads");
  parsed = { cabinets: { album: { schema: "open" } } };
  stat = { mtimeMs: 2, size: 11 };
  assert.equal(H.propertyCardCabinetConfiguredOpen("album", "schema", injected), true, "size change re-reads");
});

test("Properties foot honors config, explicit choice wins, and rename carries false", () => {
  H.resetPropertyCardCabinetDefaultsCache();
  const injected = optsFor({
    parsed: { cabinets: { album: { properties: "open" } } },
    configPath: "/tmp/foot/config.yml",
  });
  H.propertyCardFootResetAll();
  assert.equal(H.propertyCardFootIsOpen("eat/a.md", "album", injected), true, "configured-open Properties");
  assert.equal(H.propertyCardFootIsOpen("eat/b.md", "bank", injected), false);
  H.propertyCardFootSetOpen("eat/a.md", false, "album");
  assert.equal(H.propertyCardFootIsOpen("eat/a.md", "album", injected), false, "explicit close beats configured open");
  assert.equal(H.propertyCardFootRenamePath("eat/a.md", "eat/c.md"), true);
  assert.equal(H.propertyCardFootIsOpen("eat/c.md", "album", injected), false, "rename carries stored false");
  H.propertyCardFootResetAll();
  H.propertyCardFootSetOpen("eat/d.md", false, "album");
  H.resetPropertyCardCabinetDefaultsCache();
  const closed = optsFor({ parsed: {}, configPath: "/tmp/foot2/config.yml" });
  assert.equal(H.propertyCardFootIsOpen("eat/d.md", "album", closed), false);
});
