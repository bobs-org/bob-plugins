const test = require("node:test");
const assert = require("node:assert/strict");
const {
  helpers,
  makeWordEntry,
  makeSuffixEntry,
  snapshotFromEntries,
  syntaxNode,
} = require("./bob-snippets-test-helpers.cjs");

const emDash = makeSuffixEntry("--", "—");
const fe = makeWordEntry("fe", "for example");
const Fe = makeWordEntry("Fe", "For example", { canonical: "fe" });
const cb = makeWordEntry("cb", "```js\n\n```", {
  stops_utf16: [
    { index: 1, location: 3, length: 2 },
    { index: 2, location: 6, length: 0 },
  ],
  exit_utf16: 11,
});
const tab = makeWordEntry("tab", "table");

function snap(entries) {
  return snapshotFromEntries(entries);
}

function resolve(line, caret, entries, context) {
  return helpers.snippetsResolveTriggerAt(snap(entries), line, caret, context || {});
}

function caretAfter(line, trigger) {
  const index = line.lastIndexOf(trigger);
  return index + trigger.length;
}

test("word triggers expand at ASCII word boundaries including punctuation and dashes", () => {
  const catalog = [fe];
  assert.equal(resolve("fe", 2, catalog).entry.trigger, "fe");
  assert.equal(resolve("see fe", 6, catalog).entry.trigger, "fe");
  assert.equal(resolve("(fe", 3, catalog).entry.trigger, "fe");
  assert.equal(resolve("\"fe", 3, catalog).entry.trigger, "fe");
  assert.equal(resolve("'fe", 3, catalog).entry.trigger, "fe");
  assert.equal(resolve("—fe", 3, catalog).entry.trigger, "fe");
  assert.equal(resolve("–fe", 3, catalog).entry.trigger, "fe");
  assert.equal(resolve("[fe", 3, catalog).entry.trigger, "fe");
  assert.equal(resolve("[[fe", 4, catalog), null);
  assert.equal(resolve("xfe", 3, catalog), null);
  assert.equal(resolve("fe_x", 2, catalog), null);
  assert.equal(resolve("fe字", 2, catalog), null);
  assert.equal(resolve("fe9", 2, catalog), null);
  assert.equal(resolve("fe.", 2, catalog).entry.trigger, "fe");
});

test("suffix -- expands only when attached to prose and vetoes --, --3, ---, and <!--", () => {
  const catalog = [emDash];
  assert.equal(resolve("word--", 6, catalog).entry.trigger, "--");
  assert.equal(resolve("--", 2, catalog), null);
  assert.equal(resolve(" --", 3, catalog), null);
  assert.equal(resolve("--3", 2, catalog), null);
  assert.equal(resolve("word--3", 6, catalog), null);
  assert.equal(resolve("---", 3, catalog), null);
  assert.equal(resolve("<!--", 4, catalog), null);
  assert.equal(resolve("flag--", 6, catalog).entry.trigger, "--");
});

test("a longer vetoed suffix does not fall back to a shorter suffix", () => {
  const hyphen = makeSuffixEntry("-", "—");
  const catalog = [emDash, hyphen];
  assert.equal(resolve("word--3", 6, catalog), null);
  assert.equal(resolve("word---", 7, catalog), null);
  assert.equal(resolve("word-", 5, catalog).entry.trigger, "-");
});

test("multiline bodies require a standalone indented line", () => {
  const catalog = [cb];
  assert.equal(resolve("cb", 2, catalog).entry.trigger, "cb");
  assert.equal(resolve("    cb", 6, catalog).entry.trigger, "cb");
  assert.equal(resolve("x cb", 4, catalog), null);
  assert.equal(resolve("cb more", 2, catalog), null);
});

test("AST ancestors veto frontmatter, code, math, comments, urls, links, tags, and tables", () => {
  const catalog = [fe];
  const cases = [
    "frontmatter",
    "inline-code",
    "formatting-code",
    "math",
    "comment",
    "url",
    "link",
    "hashtag",
    "table",
  ];
  for (const name of cases) {
    const tree = {
      resolveInner() {
        return syntaxNode(name, syntaxNode("Document"));
      },
    };
    const got = resolve("fe", 2, catalog, {
      state: {},
      syntaxTree() { return tree; },
      lineFrom: 0,
    });
    assert.equal(got, null, name);
  }
  const paragraph = {
    resolveInner() { return syntaxNode("Paragraph", syntaxNode("Document")); },
  };
  assert.equal(resolve("fe", 2, catalog, {
    state: {},
    syntaxTree() { return paragraph; },
    lineFrom: 0,
  }).entry.trigger, "fe");
  const tableAllowed = {
    resolveInner() { return syntaxNode("table", syntaxNode("Document")); },
  };
  assert.equal(resolve("fe", 2, catalog, {
    state: {},
    syntaxTree() { return tableAllowed; },
    skipTables: false,
    settings: { skipTables: false },
    lineFrom: 0,
  }).entry.trigger, "fe");
});

test("line-lexical fallbacks catch ticks, wikilinks, block refs, Dataview, and Bob sigils", () => {
  const catalog = [fe];
  assert.equal(resolve("`fe", 3, catalog), null);
  assert.equal(resolve("[[fe", 4, catalog), null);
  assert.equal(resolve("see [[page|fe", 13, catalog), null);
  assert.equal(resolve("((fe", 4, catalog), null);
  assert.equal(resolve("[due:: fe", 9, catalog), null);
  assert.equal(resolve("(due:: fe", 9, catalog), null);
  assert.equal(resolve("<!-- fe", 7, catalog), null);
  assert.equal(resolve("@fe", 3, catalog), null);
  assert.equal(resolve("#fe", 3, catalog), null);
  assert.equal(resolve("%fe", 3, catalog), null);
  assert.equal(resolve("/fe", 3, catalog), null);
  assert.equal(resolve("^fe", 3, catalog), null);
  assert.equal(resolve("~fe", 3, catalog), null);
  assert.equal(resolve("&fe", 3, catalog), null);
  assert.equal(resolve("*fe", 3, catalog), null);
  assert.equal(resolve("=fe", 3, catalog), null);
  assert.equal(resolve("foo/fe", 6, catalog), null);
  assert.equal(resolve("https://fe", 10, catalog), null);
});

test("bank month rows refuse expansion with and without bob-ledger-tools", () => {
  const catalog = [fe];
  const row = "- [ ] $12.00 fe";
  assert.equal(resolve(row, caretAfter(row, "fe"), catalog, { path: "bank/2026-12.md" }), null);
  const stubRow = "- [ ] $ fe";
  assert.equal(resolve(stubRow, caretAfter(stubRow, "fe"), catalog, { path: "bank/2026-12.md" }), null);
  const amountRow = "- $12.00 fe";
  assert.equal(resolve(amountRow, caretAfter(amountRow, "fe"), catalog, { path: "bank/2026-12.md" }), null);
  const tripped = resolve("see fe", 6, catalog, {
    path: "notes.md",
    editor: {},
    app: {
      plugins: {
        plugins: {
          "bob-ledger-tools": {
            bankExpansionGuardTripped() { return true; },
          },
        },
      },
    },
  });
  assert.equal(tripped, null);
  const unloadedOk = resolve("see fe", 6, catalog, { path: "notes.md" });
  assert.equal(unloadedOk.entry.trigger, "fe");
});

test("denylist and direct-tab modes gate word triggers", () => {
  const catalog = [fe, tab, emDash];
  assert.equal(resolve("tab", 3, catalog, { settings: { directTabDenylist: ["tab"] } }), null);
  assert.equal(resolve("fe", 2, catalog, { settings: { directTabDenylist: ["tab"] } }).entry.trigger, "fe");
  assert.equal(resolve("fe", 2, catalog, { settings: { directTabMode: "off" } }), null);
  assert.equal(resolve("fe", 2, catalog, { settings: { directTabMode: "picker-only" } }), null);
  assert.equal(resolve("fe", 2, catalog, {
    settings: { directTabMode: "suffix-and-allowlist", directTabAllowlist: [] },
  }), null);
  assert.equal(resolve("word--", 6, catalog, {
    settings: { directTabMode: "suffix-and-allowlist", directTabAllowlist: [] },
  }).entry.trigger, "--");
  assert.equal(resolve("fe", 2, catalog, {
    settings: { directTabMode: "suffix-and-allowlist", directTabAllowlist: ["fe"] },
  }).entry.trigger, "fe");
  const pickerOnly = makeWordEntry("as", "as soon as", { direct_tab: false });
  assert.equal(resolve("as", 2, [pickerOnly]), null);
});

test("bank fallback classifies transaction, stub, and amount lines", () => {
  assert.equal(helpers.snippetsBankMonthFromPath("bank/2026-12.md"), true);
  assert.equal(helpers.snippetsBankMonthFromPath("notes.md"), false);
  assert.equal(helpers.snippetsBankLineIsProtected("- [ ] $12.00 coffee"), true);
  assert.equal(helpers.snippetsBankLineIsProtected("- [ ] $"), true);
  assert.equal(helpers.snippetsBankLineIsProtected("- $12.00 coffee"), true);
  assert.equal(helpers.snippetsBankLineIsProtected("- not a bank row"), false);
  assert.equal(helpers.snippetsBankLineIsProtected("  - [ ] $12.00 child"), false);
});
