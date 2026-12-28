// Task-merge ledger API (plan:202611/task_move_merge_split.md nav-merge):
// `api.taskMerge` preview/apply over `bobSpawnJson`, desktop-only.
const assert = require("node:assert/strict");
const test = require("node:test");
const { helpers } = require("./ledger-tools-harness.cjs");

function okReport(overrides = {}) {
  return {
    schema_version: 1,
    ok: true,
    dry_run: true,
    merges: [],
    pull_in: { choice: "none", offer_count: 0, picked_count: 0 },
    warnings: [],
    repaired_files: [],
    applied_paths: [],
    deferred_paths: [],
    error: null,
    ...overrides,
  };
}

test("taskMergeDecodeReport accepts the bob task merge schema", () => {
  const decoded = helpers.taskMergeDecodeReport(JSON.stringify(okReport()), "");
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.report.merges, []);
});

test("taskMergeDecodeReport surfaces bob errors, versions, and shapes", () => {
  const refused = helpers.taskMergeDecodeReport(
    JSON.stringify({ ...okReport(), ok: false, error: { code: "merge_source_closed", message: "closed" } }),
    "",
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "merge_source_closed");
  assert.equal(refused.message, "closed");
  assert.equal(helpers.taskMergeDecodeReport("not json", "boom").code, "unsupported");
  assert.equal(
    helpers.taskMergeDecodeReport(JSON.stringify({ ...okReport(), schema_version: 2 }), "").code,
    "bad-version",
  );
  assert.equal(
    helpers.taskMergeDecodeReport(JSON.stringify({ ...okReport(), merges: null }), "").code,
    "bad-shape",
  );
});

test("taskMergeLocatorText builds note:block-id locators", () => {
  assert.equal(
    helpers.taskMergeLocatorText({ path: "db.md", blockId: "upgrade" }),
    "db:upgrade",
  );
  assert.equal(helpers.taskMergeLocatorText({ path: "db.md", blockId: "" }), "");
  assert.equal(helpers.taskMergeLocatorText({ path: "", blockId: "upgrade" }), "");
  assert.deepEqual(
    helpers.taskMergeLocatorList([
      { path: "inbox.md", blockId: "bench" },
      { path: "inbox.md", blockId: "bench" },
      { path: "work.md", blockId: "pgdump" },
    ]),
    ["inbox:bench", "work:pgdump"],
  );
});

function makePlugin(spawn) {
  const plugin = Object.create(helpers.BobLedgerToolsTaskMergeMixin.prototype);
  return Object.assign(plugin, {
    taskMergeSpawn: spawn,
    apiStatsBobPath: () => ({ path: "bob", source: "path" }),
    statsVaultBasePath: () => "/vault",
  });
}

test("apiTaskMergePreview plans with --dry-run and dedupes sources", async () => {
  const seen = [];
  const plugin = makePlugin(async (args) => {
    seen.push(args);
    return { ok: true, report: okReport() };
  });
  const result = await plugin.apiTaskMergePreview(
    [{ path: "inbox.md", blockId: "bench" }, { path: "work.md", blockId: "pgdump" }],
    { path: "db.md", blockId: "upgrade" },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(seen[0], [
    "task", "merge", "--dry-run", "-f", "json", "-i", "db:upgrade", "inbox:bench", "work:pgdump",
  ]);
});

test("apiTaskMergePreview refuses without sources or target", async () => {
  const plugin = makePlugin(async () => ({ ok: true, report: okReport() }));
  assert.equal(
    (await plugin.apiTaskMergePreview([], { path: "db.md", blockId: "upgrade" })).code,
    "missing",
  );
  assert.equal(
    (await plugin.apiTaskMergePreview([{ path: "inbox.md", blockId: "bench" }], {})).code,
    "missing",
  );
});

test("apiTaskMergeApply passes picks and skips -p when unpicked", async () => {
  const seen = [];
  const plugin = makePlugin(async (args) => {
    seen.push(args);
    return { ok: true, report: okReport() };
  });
  const into = { path: "db.md", blockId: "upgrade" };
  const sources = [{ path: "inbox.md", blockId: "bench" }];
  await plugin.apiTaskMergeApply(sources, into, [{ key: "a" }, { key: "b" }]);
  assert.ok(seen[0].includes("-p"));
  assert.ok(seen[0].includes("a,b"));
  assert.ok(!seen[0].includes("--dry-run"));
  assert.ok(seen[0].includes("-o"));
  await plugin.apiTaskMergeApply(sources, into, null);
  assert.ok(!seen[1].includes("-p"));
  await plugin.apiTaskMergeApply(sources, into, []);
  assert.ok(!seen[2].includes("-p"));
});

test("the taskMerge api shape carries version 1 with preview and apply", () => {
  const plugin = makePlugin(async () => ({ ok: true, report: okReport() }));
  const api = plugin.taskMergeApi();
  assert.equal(api.version, 1);
  assert.equal(typeof api.preview, "function");
  assert.equal(typeof api.apply, "function");
  assert.equal(helpers.TASK_MERGE_API_VERSION, 1);
  assert.equal(helpers.TASK_MERGE_MOBILE_MESSAGE, "⤵ merging needs the desktop app");
});

// Filing (plan:202612/send_task_from_obsidian_1.md, bridge): notes, sections,
// drawers, tasks without an ID, and the places inside a note.
const KEYED = { key: "inbox.md@4f1c09ab~2" };
const BENCH = { path: "inbox.md", blockId: "bench" };

test("a destination is a task, a drawer, a note, or a section", () => {
  const into = helpers.taskMergeIntoArgs;
  assert.deepEqual(into({ path: "db.md", blockId: "upgrade" }), ["-i", "db:upgrade"]);
  assert.deepEqual(
    into({ path: "db.md", blockId: "upgrade", drawer: "Future Work" }),
    ["-i", "db:upgrade", "--drawer=Future Work"],
  );
  assert.deepEqual(into({ note: "question/disk_life.md" }), ["-i", "question/disk_life"]);
  assert.deepEqual(
    into({ note: "dev.md", section: '"-iOS ideas"' }),
    ["-i", "dev", '--section="-iOS ideas"'],
  );
  assert.equal(into({ note: "dev.md", section: " " }), null, "a blank section is not the whole note");
  assert.equal(into({ note: "" }), null);
  assert.equal(into(null), null);
});

test("a Links stage row never files into the section its task sits in", () => {
  // These rows carry the note, section, and key that the task was found under.
  const row = { path: "db.md", note: "db", section: "Tasks", key: "db.md#^upgrade" };
  assert.equal(helpers.taskMergeIntoArgs({ ...row, blockId: "" }), null);
  assert.deepEqual(helpers.taskMergeIntoArgs({ ...row, blockId: "upgrade" }), ["-i", "db:upgrade"]);
  assert.equal(helpers.taskMergeSourceText({ ...row, blockId: "" }), "");
});

test("one source that can't be named refuses the whole merge", async () => {
  const seen = [];
  const plugin = makePlugin(async (args) => seen.push(args));
  assert.equal(helpers.taskMergeSourceText(KEYED), "inbox.md@4f1c09ab~2");
  for (const bad of [{ path: "inbox.md", blockId: "" }, { key: "inbox.md@4f1c" }]) {
    const result = await plugin.apiTaskMergeApply([BENCH, bad], { path: "db.md", blockId: "upgrade" });
    assert.equal(result.code, "missing");
  }
  assert.deepEqual(seen, []);
});

// A bob that answers the capability question, then every other call.
function makeFilingPlugin(answer) {
  const seen = [];
  const plugin = makePlugin(async (args, options = {}) => {
    seen.push(args);
    if (options.decode === helpers.taskMergeDecodeCapability) {
      return answer.capability
        ? helpers.taskMergeDecodeCapability(answer.capability, "")
        : { ok: true, report: { present: true } };
    }
    return { ok: true, report: okReport() };
  });
  plugin.taskMergeIsDesktop = () => answer.desktop !== false;
  return { plugin, seen };
}

test("filing asks once whether bob can, then previews and applies", async () => {
  const { plugin, seen } = makeFilingPlugin({});
  const into = { note: "travel.md", section: '"Ideas"' };
  assert.equal((await plugin.apiTaskMergePreview([KEYED], into)).ok, true);
  assert.equal((await plugin.apiTaskMergeApply([KEYED], into, null)).ok, true);
  const place = ["-i", "travel", '--section="Ideas"', "inbox.md@4f1c09ab~2"];
  assert.deepEqual(seen, [
    ["task", "merge", "--dry-run", "-f", "json", "-p", ",", "-i", "x", "x:x"],
    ["task", "merge", "--dry-run", "-f", "json", ...place],
    ["task", "merge", "-o", "-r", "10", "-f", "json", ...place],
  ]);
});

test("an older bob still merges tasks, and is never asked to file one", async () => {
  // What bob 0.10.0+253 printed: the same refusal, without the new fields.
  const { plugin, seen } = makeFilingPlugin({
    capability: JSON.stringify(okReport({ ok: false, error: { code: "merge_pull_in_invalid" } })),
  });
  const filings = [
    [[BENCH], { note: "dev_ideas.md" }],
    [[BENCH], { path: "db.md", blockId: "upgrade", drawer: "Ideas" }],
    [[KEYED], { path: "lab.md", blockId: "cloning" }],
  ];
  for (const [sources, into] of filings) {
    for (const result of [
      await plugin.apiTaskMergePreview(sources, into),
      await plugin.apiTaskMergeApply(sources, into, null),
    ]) {
      assert.deepEqual(
        [result.ok, result.code, result.message],
        [false, "unsupported", "Update bob to file tasks as notes"],
      );
    }
  }
  assert.ok(seen.every((args) => args.includes("x:x")), "only the question ran");
  seen.length = 0;
  const task = { path: "db.md", blockId: "upgrade" };
  assert.equal((await plugin.apiTaskMergeApply([BENCH], task, null)).ok, true);
  assert.deepEqual(seen, [
    ["task", "merge", "-o", "-r", "10", "-f", "json", "-i", "db:upgrade", "inbox:bench"],
  ]);
});

test("a bob that was updated files at once, and a phone never can", async () => {
  const answer = { capability: "not json" };
  const { plugin, seen } = makeFilingPlugin(answer);
  assert.equal((await plugin.apiTaskMergeCapability()).code, "unsupported");
  answer.capability = JSON.stringify(okReport({ ok: false, planned_paths: [], write_images: [] }));
  assert.deepEqual(await plugin.apiTaskMergeCapability(), { ok: true });
  assert.deepEqual(await plugin.apiTaskMergeCapability(), { ok: true });
  assert.equal(seen.length, 2, "a yes is remembered");
  const phone = makeFilingPlugin({ desktop: false });
  assert.deepEqual(await phone.plugin.apiTaskMergeCapability(), {
    ok: false, code: "desktop_only", message: helpers.TASK_MERGE_FILING_MOBILE_MESSAGE,
  });
  assert.deepEqual(phone.seen, []);
});

test("a preview can plan the offers that apply will take", async () => {
  const { plugin, seen } = makeFilingPlugin({});
  const picks = [{ key: "a" }, { key: "b" }, { key: "a" }];
  await plugin.apiTaskMergePreview([BENCH], { path: "db.md", blockId: "upgrade" }, { picks });
  assert.deepEqual(seen, [
    ["task", "merge", "--dry-run", "-f", "json", "-p", "a,b", "-i", "db:upgrade", "inbox:bench"],
  ]);
});

test("a run that failed after it wrote keeps its report", () => {
  const failed = (extra) => helpers.taskMergeDecodeReport(JSON.stringify(okReport({
    ok: false, dry_run: false, error: { code: "git_commit_failed", message: "no commit" }, ...extra,
  })), "");
  const wrote = failed({ applied_paths: ["dev.md"], summary: "Merged 1 task into “T”" });
  assert.equal(wrote.ok, false);
  assert.equal(wrote.report.summary, "Merged 1 task into “T”");
  assert.equal(failed({}).report, undefined);
});

test("the shared spawn hands a failed run's report to its caller", async () => {
  const report = okReport({
    ok: false, applied_paths: ["dev.md"], error: { code: "partial_write", message: "locked" },
  });
  const result = await helpers.bobSpawnJson(["task", "merge"], helpers.taskMergeDecodeReport, {
    execFile: (_path, _args, _options, done) => done(
      Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify(report), "",
    ),
  });
  assert.deepEqual([result.ok, result.code, result.message], [false, "partial_write", "locked"]);
  assert.deepEqual(result.report.applied_paths, ["dev.md"]);
});

test("places are read from the draft that capture would complete", () => {
  const draft = helpers.taskMergePlacesDraft;
  const source = { path: "dev.md", blockId: "noodle" };
  assert.equal(draft({ source, note: "sase.md", place: "section", text: '"iOS' }), '@dev+noodle > @sase#"iOS');
  assert.equal(draft({ source, note: "dev.md", place: "task", text: "disk#" }), "@dev+noodle > @dev+disk#");
  assert.equal(draft({ source: { path: "dev.md" }, note: "dev.md", place: "section" }), "@dev+x > @dev#");
  assert.equal(draft({ source: { path: "my note.md" }, note: "dev.md", place: "section" }), "@x+x > @dev#");
  // Tasks without a block ID are only in the rows of a draft that starts there.
  assert.equal(draft({ source, note: "dev.md", place: "task", text: "" }), "@dev+");
  assert.equal(draft({ source, note: "home/garage.md", place: "task" }), "@home/garage+");
  assert.equal(draft({ source, note: "", place: "section" }), "");
  assert.equal(draft({ source, note: "dev.md", place: "drawer" }), "");
});

test("places decode bob's rows, and its refusals", () => {
  const decode = (body) => helpers.taskMergeDecodePlaces(JSON.stringify(body), "");
  const rows = { ok: true, schema_version: 1, context: "section", candidates: [{ title: "Ideas" }] };
  assert.deepEqual(decode(rows), { ok: true, report: rows });
  assert.equal(decode({ ...rows, context: null }).code, "no-places");
  assert.equal(decode({ ok: false, error: "bad cursor" }).message, "bad cursor");
  assert.equal(decode({ ...rows, schema_version: 2 }).code, "unsupported");
  assert.equal(helpers.taskMergeDecodePlaces("", "boom").code, "unsupported");
});

test("one places request runs at a time, and the newest one waits", async () => {
  const started = [];
  const plugin = makePlugin((args) => new Promise((resolve) => {
    started.push({ args, resolve: (rows) => resolve({ ok: true, report: { candidates: rows } }) });
  }));
  const ask = (text) => plugin.taskMergeApi().places({
    source: { path: "dev.md" }, note: "dev.md", place: "section", text,
  });
  const answers = ["é", "éc", "écl"].map(ask);
  assert.equal(started.length, 1);
  // The cursor counts bytes.
  assert.deepEqual(started[0].args, ["capture-complete", "-c", "16", "-f", "json", "--", "@dev+x > @dev#é"]);
  assert.equal((await answers[1]).code, "superseded");
  started[0].resolve(["first"]);
  assert.deepEqual((await answers[0]).report.candidates, ["first"]);
  await new Promise(setImmediate);
  assert.equal(started.length, 2);
  assert.equal(started[1].args.at(-1), "@dev+x > @dev#écl");
  started[1].resolve(["last"]);
  assert.deepEqual((await answers[2]).report.candidates, ["last"]);
});

test("only the tasks of a note are listed in full", async () => {
  const ran = [];
  const plugin = makePlugin(async (args) => {
    ran.push(args);
    return { ok: true, report: { candidates: [] } };
  });
  const ask = (text) => plugin.taskMergeApi().places({
    source: { path: "dev.md" }, note: "sase.md", place: "task", text,
  });
  await ask("");
  await ask("upg#");
  assert.deepEqual(ran, [
    ["capture-complete", "-a", "-c", "6", "-f", "json", "--", "@sase+"],
    ["capture-complete", "-c", "19", "-f", "json", "--", "@dev+x > @sase+upg#"],
  ]);
});

// Demote shares the desktop bridge and filing envelope with merge.
test("taskDemote v1 previews one precise row, then writes offline with a bounded lock wait", async () => {
  const calls = [];
  const body = {
    schema_version: 1, ok: true, dry_run: true, task: { path: "inbox.md", block_id: "bench" },
    home: { path: "db.md", line: 3, block_id: "bench", text: "- Bench ^bench" },
    rows: ["  - Bench ^bench"], dropped: [], renamed_block_ids: [],
    planned_paths: ["db.md", "inbox.md"],
    write_images: ["db.md", "inbox.md"].map((path) => ({ path, before_sha256: "a", after_sha256: "b" })),
  };
  const plugin = makePlugin(async (args, { commandLabel, decode }) => {
    calls.push(args);
    assert.equal(commandLabel, "bob task demote");
    return decode(JSON.stringify(body), "");
  });
  plugin.taskMergeIsDesktop = () => true;
  const api = plugin.taskDemoteApi();
  assert.equal(api.version, 1);
  const row = { path: "db.md", line: 4 };
  assert.deepEqual((await api.preview(BENCH, row)).report, body);
  body.dry_run = false;
  assert.ok((await api.apply(BENCH, row)).ok);
  assert.deepEqual(calls, [
    ["task", "demote", "--dry-run", "-f", "json", "--row", "db:4", "--", "inbox:bench"],
    ["task", "demote", "-o", "-r", "10", "-f", "json", "--row", "db:4", "--", "inbox:bench"],
  ]);
  body.dry_run = true;
  await api.preview(BENCH, { path: "db.md", blockId: "owner" });
  assert.deepEqual(calls.at(-1).slice(-4), ["--into", "db:owner", "--", "inbox:bench"]);
  for (const into of [{}, { ...row, line: 0 }, { ...row, blockId: "ship" }]) {
    assert.equal((await api.apply(BENCH, into)).code, "missing");
  }
  plugin.taskMergeIsDesktop = () => false;
  assert.equal((await api.preview(BENCH, row)).code, "desktop_only");
  assert.equal(calls.length, 3);
});

test("demote keeps bob's merge hint and partial writes, and rejects missing Undo data", async () => {
  let stdout;
  const plugin = makePlugin(async (_args, { decode }) => decode(stdout, ""));
  plugin.taskMergeIsDesktop = () => true;
  const api = plugin.taskDemoteApi();
  const row = { path: "db.md", line: 2 };
  const error = { code: "demote_pomodoro", message: "A Pomodoro links to ^bench", merge_works: true };
  stdout = JSON.stringify({ schema_version: 1, ok: false, error });
  assert.deepEqual((await api.preview(BENCH, row)).error, error);
  stdout = JSON.stringify({ schema_version: 1, ok: false, error, applied_paths: ["db.md"] });
  assert.deepEqual((await api.apply(BENCH, row)).report.applied_paths, ["db.md"]);
  stdout = JSON.stringify(okReport());
  assert.equal((await api.preview(BENCH, row)).code, "bad-shape");
  stdout = "";
  assert.equal((await api.preview(BENCH, row)).code, "unsupported");
});
