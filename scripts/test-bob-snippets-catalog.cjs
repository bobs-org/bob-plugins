const test = require("node:test");
const assert = require("node:assert/strict");
const {
  helpers,
  makeWordEntry,
  makeSuffixEntry,
  snapshotFromEntries,
} = require("./bob-snippets-test-helpers.cjs");

function compassText() {
  return "🧭  → .";
}

test("parseExportDocument accepts schema v1 obsidian documents", () => {
  const snapshot = helpers.snippetsParseExportDocument({
    schema_version: 1,
    profile: "obsidian",
    revision: "sha256:abc",
    tab_mode: "all",
    entries: [
      {
        trigger: "fe",
        canonical: "fe",
        match: "word",
        text: "for example",
        stops_utf16: [],
        exit_utf16: 11,
        direct_tab: true,
        description: null,
      },
    ],
  });
  assert.equal(snapshot.source, "cli");
  assert.equal(snapshot.revision, "sha256:abc");
  assert.equal(snapshot.wordMap.get("fe").text, "for example");
  assert.equal(snapshot.skippedCount, 0);
  assert.ok(Object.isFrozen(snapshot));
});

test("parseExportDocument rejects the wrong schema, profile, and CRLF", () => {
  assert.throws(() => helpers.snippetsParseExportDocument({
    schema_version: 2,
    profile: "obsidian",
    revision: "x",
    entries: [],
  }), /schema/);
  assert.throws(() => helpers.snippetsParseExportDocument({
    schema_version: 1,
    profile: "capture",
    revision: "x",
    entries: [],
  }), /profile/);
  assert.throws(() => helpers.snippetsParseExportDocument({
    schema_version: 1,
    profile: "obsidian",
    revision: "x",
    entries: [{
      trigger: "fe",
      canonical: "fe",
      match: "word",
      text: "for example\r\n",
      stops_utf16: [],
      exit_utf16: 13,
      direct_tab: true,
    }],
  }), /carriage return/);
});

test("surrogate-pair bounds reject a stop that splits 🧭", () => {
  const text = compassText();
  assert.equal(text.length, 7);
  assert.throws(() => helpers.snippetsParseExportDocument({
    schema_version: 1,
    profile: "obsidian",
    revision: "x",
    entries: [{
      trigger: "nav",
      canonical: "nav",
      match: "word",
      text,
      stops_utf16: [{ index: 1, location: 1, length: 0 }],
      exit_utf16: 7,
      direct_tab: true,
    }],
  }), /surrogate/);
});

test("quarantine skips #{var} and #[call] bodies without dropping siblings", () => {
  const snapshot = helpers.snippetsParseExportDocument({
    schema_version: 1,
    profile: "obsidian",
    revision: "x",
    entries: [
      {
        trigger: "fe",
        canonical: "fe",
        match: "word",
        text: "for example",
        stops_utf16: [],
        exit_utf16: 11,
        direct_tab: true,
      },
      {
        trigger: "prj",
        canonical: "prj",
        match: "word",
        text: "project #{project}",
        stops_utf16: [],
        exit_utf16: 18,
        direct_tab: true,
      },
      {
        trigger: "outer",
        canonical: "outer",
        match: "word",
        text: "see #[inner]",
        stops_utf16: [],
        exit_utf16: 12,
        direct_tab: true,
      },
    ],
  });
  assert.equal(snapshot.skippedCount, 2);
  assert.equal(snapshot.entries.length, 1);
  assert.equal(snapshot.entries[0].trigger, "fe");
  assert.equal(snapshot.wordMap.get("prj"), undefined);
});

test("fallback snapshot is the built-in -- → — suffix entry", () => {
  const snapshot = helpers.snippetsBuildFallbackSnapshot();
  assert.equal(snapshot.source, "fallback");
  assert.equal(snapshot.suffixEntries.length, 1);
  assert.equal(snapshot.suffixEntries[0].trigger, "--");
  assert.equal(snapshot.suffixEntries[0].text, "—");
  assert.equal(snapshot.suffixEntries[0].direct_tab, true);
});

test("picker ranker uses exact, prefix, then body with alphabetical ties", () => {
  const entries = [
    makeWordEntry("demo", "for example", { canonical: "demo" }),
    makeWordEntry("Demo", "For example", { canonical: "demo" }),
    makeWordEntry("greet", "hello there", { canonical: "greet" }),
    makeWordEntry("em", "demo inside body", { canonical: "em" }),
    makeWordEntry("a__b", "literal", { canonical: "a__b" }),
  ];
  const rows = helpers.snippetsBuildCanonicalRows(entries);
  const empty = helpers.snippetsRankPickerRows(rows, "");
  assert.deepEqual(empty.map((row) => row.entry.canonical), ["a__b", "demo", "em", "greet"]);
  assert.ok(empty.every((row) => row.match == null));

  const ranked = helpers.snippetsRankPickerRows(rows, "demo");
  assert.equal(ranked[0].entry.canonical, "demo");
  assert.equal(ranked[0].match, "exact");
  const body = ranked.find((row) => row.entry.canonical === "em");
  assert.equal(body.match, "body");
  assert.ok(ranked.findIndex((row) => row.entry.canonical === "em") >
    ranked.findIndex((row) => row.entry.canonical === "demo"));

  const prefix = helpers.snippetsRankPickerRows(rows, "dem");
  assert.deepEqual(prefix.map((row) => row.entry.canonical), ["demo", "em"]);
  assert.equal(prefix[0].match, "prefix");
  assert.equal(prefix[1].match, "body");

  const hello = helpers.snippetsRankPickerRows(
    helpers.snippetsBuildCanonicalRows([
      makeWordEntry("greet", "hello"),
      makeWordEntry("demo", "hello"),
    ]),
    "hello",
  );
  assert.deepEqual(hello.map((row) => row.entry.canonical), ["demo", "greet"]);
});

test("uppercase query and forceCapitalized select the capitalized alias", () => {
  const rows = helpers.snippetsBuildCanonicalRows([
    makeWordEntry("fe", "for example", { canonical: "fe" }),
    makeWordEntry("Fe", "For example", { canonical: "fe" }),
  ]);
  const ranked = helpers.snippetsRankPickerRows(rows, "Fe");
  const row = ranked[0];
  assert.equal(helpers.snippetsDisplayEntry(row, "Fe").text, "For example");
  assert.equal(helpers.snippetsDisplayEntry(row, "fe").text, "for example");
  assert.equal(helpers.snippetsDisplayEntry(row, "fe", { forceCapitalized: true }).text, "For example");
});

test("suffix entries sort longest-first", () => {
  const snapshot = snapshotFromEntries([
    makeSuffixEntry("-", "—"),
    makeSuffixEntry("--", "—"),
  ]);
  assert.deepEqual(snapshot.suffixEntries.map((entry) => entry.trigger), ["--", "-"]);
  assert.equal(snapshot.maxTriggerLen, 2);
});

test("only a bound sase project enters lookup and preview, including repeated UTF-16 ranges", () => {
  const text = "🙂 #{project} / #{project}!";
  const entries = [
    makeWordEntry("ok", "ready"),
    makeWordEntry("bd", text, {
      stops_utf16: [
        { index: 1, location: 3, length: 10 },
        { index: 2, location: 3, length: text.length - 4 },
        { index: 3, location: text.length - 1, length: 0 },
        { index: 0, location: text.length, length: 0 },
      ],
    }),
    makeWordEntry("mixed", "#{project} #{other}"),
    makeWordEntry("call", "#[bad] #{project}"),
  ];
  const doc = { schema_version: 1, profile: "sase", revision: "a", entries };
  assert.throws(() => helpers.snippetsParseExportDocument(doc), /profile/);
  const base = helpers.snippetsParseExportDocument(doc, "sase");
  assert.equal(base.skippedCount, 3);
  assert.deepEqual([...base.wordMap.keys()], ["ok"]);
  assert.equal(helpers.snippetsProjectSnapshot(base, null), base);
  for (const project of ["abc", "long-project-name", "abc"]) {
    const bound = helpers.snippetsProjectSnapshot(base, project);
    assert.equal(helpers.snippetsProjectSnapshot(base, project), bound);
    const expected = "🙂 " + project + " / " + project + "!";
    const entry = bound.wordMap.get("bd");
    assert.equal(entry.text, expected);
    assert.equal(entry.exit_utf16, expected.length);
    assert.deepEqual(entry.stops_utf16, [
      { index: 1, location: 3, length: project.length },
      { index: 2, location: 3, length: expected.length - 4 },
      { index: 3, location: expected.length - 1, length: 0 },
      { index: 0, location: expected.length, length: 0 },
    ]);
    assert.equal(bound.skippedCount, 2);
    assert.deepEqual(bound.entries.map(entry => entry.trigger), ["ok", "bd"]);
    assert.equal(helpers.snippetsPickerRankSnapshot(bound, "bd")[0].entry, entry);
  }
  assert.equal(base.requiresProject.wordMap.get("bd").text, text);
  const obsidian = helpers.snippetsParseExportDocument({ ...doc, profile: "obsidian" });
  assert.equal(helpers.snippetsProjectSnapshot(obsidian, "dev"), obsidian);
  assert.equal(obsidian.wordMap.has("bd"), false);
});
