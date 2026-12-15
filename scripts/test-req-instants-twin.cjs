// Requirement birth minutes (bob-cli-z1.4): the req-instants twin of bob-cli
// `src/native/req_instants.rs`. The cycler owns `req-instants-twin.js`; nav,
// Block ID Prompt, and bob-ledger-tools copy it byte for byte, and every
// bundle runs bob-cli's `tests/fixtures/req_instants/vectors.json` (copied
// byte for byte into each plugin): the line resolver (RI), placer (RP),
// remover (RR), semantic text (RK, through each RQ twin's `taskReqKeyText`),
// the forest's `createdAt` and effective birth (RF), and the write gate (RG,
// through bob-ledger-tools' `api.reqInstants` document gate).
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers: cycler } = require("./task-status-cycler-harness.cjs");
const { helpers: nav } = require("./navigation-hotkeys-harness.cjs");
const { helpers: blockId } = require("./block-id-prompt-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");
const { sourceOf, linesOf, digest8 } = require("./task-reqs-vectors.cjs");

const PLUGINS = path.join(__dirname, "..", "plugins");
const CANONICAL_DIR = path.join(__dirname, "..", "..", "..", "..", "..", "tests", "fixtures", "req_instants");
const FIXTURE_FILES = ["README.md", "vectors.json"];
const OWNER = "task-status-cycler";
const COPIES = [
  { id: OWNER, fragment: "021a-req-instants-twin.js", before: "195-task-reqs-twin.js", exports: "211-task-reqs-exports.js", helpers: cycler, rq: true },
  { id: "bob-navigation-hotkeys", fragment: "014b-req-instants-twin.js", before: "695-task-reqs-twin.js", exports: "728-task-reqs-exports.js", helpers: nav, rq: true },
  { id: "block-id-prompt", fragment: "014b-req-instants-twin.js", before: "166-task-reqs-twin.js", exports: "171-task-reqs-exports.js", helpers: blockId, rq: true },
  { id: "bob-ledger-tools", fragment: "081a-req-instants-twin.js", before: "139-task-reqs.js", exports: "351-exports-req-instants.js", helpers: ledger, rq: false },
];
const TWIN_HELPERS = [
  "reqInstantsParseMinute",
  "reqInstantsMaskInlineCode",
  "reqInstantsHeadRest",
  "reqBirth",
  "reqBirthInRest",
  "reqBirthInText",
  "reqBirthPeel",
  "reqBirthPlace",
  "reqBirthRemove",
  "reqBirthStamp",
  "reqBirthIsSameMinute",
  "reqBirthIsRecurringLine",
  "reqBirthReferenceMinute",
  "reqBirthEffective",
];

const fragmentPath = (plugin, file) => path.join(PLUGINS, plugin, "src", file);
const manifestOf = (plugin) => JSON.parse(fs.readFileSync(fragmentPath(plugin, "fragments.json"), "utf8"));
const fixtureDir = (plugin) => path.join(PLUGINS, plugin, "scripts", "fixtures", "req_instants");
const vectors = JSON.parse(fs.readFileSync(path.join(fixtureDir(OWNER), "vectors.json"), "utf8"));
const casesOf = (op) => vectors.cases.filter((vector) => vector.op === op);

// The RQ twin's semantic text, or bob-ledger-tools' display equivalent.
function keyTextOf(entry, text) {
  return entry.rq ? entry.helpers.taskReqKeyText(text) : ledger.stripNoteStamp(entry.helpers.reqBirthPeel(text));
}

// The owner's valid `created_at`, through bob-ledger-tools' task resolver
// (`note_stamp::task_birth_minute`).
function ownerBirth(line) {
  const resolved = ledger.taskInstants(line);
  return resolved && resolved.created ? resolved.created.minute || null : null;
}

test("four source fragments, manifests, bundles, fixtures, and exports stay in sync", () => {
  const canonical = fs.readFileSync(fragmentPath(OWNER, COPIES[0].fragment));
  for (const entry of COPIES) {
    const manifest = manifestOf(entry.id);
    const at = manifest.indexOf(entry.fragment);
    assert.notEqual(at, -1, `${entry.id} lists its req-instants twin`);
    assert.ok(at < manifest.indexOf(entry.before), `${entry.id} loads the twin before its req readers`);
    assert.ok(manifest.indexOf(entry.exports) > at, `${entry.id} exports the twin after it is defined`);
    const source = fs.readFileSync(fragmentPath(entry.id, entry.fragment));
    assert.ok(source.equals(canonical), `${entry.id} ${entry.fragment} is a byte-for-byte copy of the cycler's; recopy it`);
    assert.match(source.toString("utf8"), /bob-req-instants-twin-v1/);
    const bundle = fs.readFileSync(path.join(PLUGINS, entry.id, "main.js"), "utf8");
    assert.ok(bundle.includes(`// ---- src/${entry.fragment} ----\n${source.toString("utf8")}`), `${entry.id} bundles the twin verbatim`);
    for (const helper of TWIN_HELPERS) {
      assert.equal(typeof entry.helpers[helper], "function", `${entry.id} exports ${helper}`);
    }
    for (const name of FIXTURE_FILES) {
      assert.ok(
        fs.readFileSync(path.join(fixtureDir(entry.id), name)).equals(fs.readFileSync(path.join(fixtureDir(OWNER), name))),
        `${entry.id} ${name} matches the cycler's copy`,
      );
    }
  }
});

test("req-instant fixtures match bob-cli when the bob-cli checkout is present", (t) => {
  if (!fs.existsSync(CANONICAL_DIR)) {
    t.diagnostic("bob-cli fixtures are not beside this checkout; only the cross-repository comparison is unavailable");
    return;
  }
  for (const name of FIXTURE_FILES) {
    assert.ok(
      fs.readFileSync(path.join(fixtureDir(OWNER), name)).equals(fs.readFileSync(path.join(CANONICAL_DIR, name))),
      `${name} matches bob-cli's canonical fixture`,
    );
  }
});

test("the vector file has the shape this runner understands", () => {
  assert.equal(vectors.schema_version, 1);
  assert.deepEqual(
    [...new Set(vectors.cases.map((vector) => vector.op))].sort(),
    ["forest", "gate", "key_text", "place", "remove", "resolve"],
  );
  const ids = vectors.cases.map((vector) => vector.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
});

for (const entry of COPIES) {
  const h = entry.helpers;

  test(`${entry.id}: RI resolve`, () => {
    for (const vector of casesOf("resolve")) {
      assert.deepEqual(h.reqBirth(vector.input), vector.expect, vector.id);
    }
  });

  test(`${entry.id}: RP place, refusals, and idempotence`, () => {
    for (const vector of casesOf("place")) {
      const placed = h.reqBirthPlace(vector.input, vector.minute);
      assert.equal(placed.line, vector.expect.line, `${vector.id} line`);
      assert.equal(placed.refused, vector.expect.refused, `${vector.id} refused`);
      assert.equal(placed.changed, placed.line !== vector.input, `${vector.id} changed`);
      if (placed.refused === null) {
        assert.deepEqual(h.reqBirth(placed.line), { minute: vector.minute, issue: null }, `${vector.id} resolves`);
        const again = h.reqBirthPlace(placed.line, vector.minute);
        assert.equal(again.line, placed.line, `${vector.id} second pass`);
        assert.equal(again.changed, false, `${vector.id} second pass changes nothing`);
      }
    }
  });

  test(`${entry.id}: RR remove and idempotence`, () => {
    for (const vector of casesOf("remove")) {
      const once = h.reqBirthRemove(vector.input);
      assert.equal(once, vector.expect, vector.id);
      assert.equal(h.reqBirthRemove(once), once, `${vector.id} second pass`);
    }
  });

  test(`${entry.id}: RK semantic req text`, () => {
    for (const vector of casesOf("key_text")) {
      assert.equal(keyTextOf(entry, vector.input), vector.expect, vector.id);
    }
  });

  test(`${entry.id}: RF forest createdAt, effective birth, and key text`, () => {
    for (const vector of casesOf("forest")) {
      const contents = sourceOf(vector);
      const lines = linesOf(contents);
      const forest = h.taskReqForest(contents);
      const expected = vector.expect.nodes;
      if (entry.rq) {
        assert.deepEqual(forest.map((node) => node.line), expected.map((node) => node.line), `${vector.id} lines`);
      }
      for (const want of expected) {
        const node = forest.find((row) => row.line === want.line);
        assert.ok(node, `${vector.id} req at line ${want.line}`);
        assert.equal(node.depth, want.depth, `${vector.id} depth at ${want.line}`);
        assert.equal(node.createdAt, want.created_at, `${vector.id} created_at at ${want.line}`);
        const birth = ownerBirth(lines[node.ownerLine - 1]);
        assert.equal(h.reqBirthEffective(forest, birth, node.lineIndex), want.effective, `${vector.id} effective at ${want.line}`);
        assert.equal(keyTextOf(entry, node.text), want.key_text, `${vector.id} key_text at ${want.line}`);
        // The line-level resolver agrees with the forest on req lines.
        assert.equal(h.reqBirth(lines[node.lineIndex]).minute, node.createdAt, `${vector.id} line-level at ${want.line}`);
      }
    }
  });

  test(`${entry.id}: RG write gate and a second pass`, () => {
    for (const vector of casesOf("gate")) {
      const contents = sourceOf(vector);
      const context = ledger.reqInstantsWriteContext(contents, vector.parent - 1);
      assert.ok(context, `${vector.id} parent has an owner`);
      const gate = (head) => h.reqBirthStamp(
        head,
        vector.minute,
        context.reference,
        context.ownerRecurring,
        vector.in_creation_session === true,
      );
      const once = gate(vector.head);
      assert.equal(once, vector.expect, vector.id);
      assert.equal(gate(once), once, `${vector.id} second pass`);
    }
  });

  if (entry.rq) {
    test(`${entry.id}: a placed field never changes the req's row key`, () => {
      const owner = "- [ ] #task Owner [created_at:: 2026-12-15T12:12] [created::2026-12-15] ^owner";
      const keyOf = (line) => {
        const [node] = h.taskReqForest(`${owner}\n${line.replace(/\r?\n$/, "")}\n`);
        assert.ok(node, `a req for ${JSON.stringify(line)}`);
        return h.taskReqRowKey("owner", node, digest8);
      };
      for (const vector of casesOf("place")) {
        const placed = h.reqBirthPlace(vector.input, vector.minute);
        if (placed.refused !== null || !vector.input.startsWith("\t")) {
          continue;
        }
        assert.equal(keyOf(placed.line), keyOf(h.reqBirthRemove(vector.input)), vector.id);
      }
    });
  }
}

test("ledger RG through api.reqInstants.gate matches the vectors", () => {
  const api = ledger.createReqInstantsApi();
  assert.equal(api.version, 1);
  assert.equal(api.key, "created_at");
  for (const vector of casesOf("gate")) {
    const gated = api.gate(sourceOf(vector), vector.parent - 1, vector.head, vector.minute, {
      inCreationSession: vector.in_creation_session === true,
    });
    assert.equal(gated, vector.expect, vector.id);
  }
});

test("api.reqInstants never throws and keeps bad input plain", () => {
  const api = ledger.createReqInstantsApi();
  assert.deepEqual(api.resolve(undefined), { minute: null, issue: null });
  assert.equal(api.peel(null), "");
  assert.deepEqual(api.place("\t- [ ] Req", "2026-12-15 12:24"), {
    line: "\t- [ ] Req",
    changed: false,
    refused: "req_time_malformed",
  });
  assert.equal(api.remove("\t- [ ] Req [created_at:: 2026-12-15T12:24]"), "\t- [ ] Req");
  // A parent that is neither a task nor a req has no owner: the head stays plain.
  assert.equal(api.context("- plain bullet\n", 0), null);
  assert.equal(api.gate("- plain bullet\n", 0, "\t- [ ] Req", "2026-12-15T12:24"), "\t- [ ] Req");
  assert.equal(api.gate("x", 7, "\t- [ ] Req", "2026-12-15T12:24"), "\t- [ ] Req");
});
