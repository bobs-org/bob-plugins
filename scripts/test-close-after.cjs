// bob task close-after owns the rule. Exercise the real reverse index,
// bridge, gesture ordering and guarded take-back with the shared examples.
const assert = require("node:assert/strict");
const test = require("node:test");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const {
  TaskStatusCyclerPlugin, helpers: cycler, createInMemoryObsidianApp, createTextEditor,
  attachActiveMarkdownView, installTasksCloseCommand, flushAsyncActions, notices,
} = require("./task-status-cycler-harness.cjs");
const Ledger = require("../plugins/bob-ledger-tools/main.js");
const { helpers: nav } = require("./navigation-hotkeys-harness.cjs");
const { parseRelationConfigYaml } = require("./relation-config-yaml-test-helper.cjs");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");
const h = Ledger.helpers;
const fixture = (plugin) => path.join(__dirname, "..", "plugins", plugin, "scripts/fixtures/close_after/vectors.json");
const { settings, vectors, defaults } = require(fixture("bob-ledger-tools"));
const example = (id) => vectors.find((row) => row.id === id);
const root = { path: "work.md", blockId: "build" };
const first = example("CA1");
const reportPath = "reports.md";
const before = first.notes[reportPath].split("\n")[0];
const row = { path: reportPath, title: "Some report", block_id: "r", line: 1, before, after: first.after };
const digest = (text) => crypto.createHash("sha256").update(text).digest("hex");

test("all three plugins share bob's close_after vectors", { skip: BOB_CLI_SKIP }, () => {
  const expected = fs.readFileSync(bobCliFixturePath("close_after", "vectors.json"));
  for (const id of ["bob-ledger-tools", "bob-navigation-hotkeys", "task-status-cycler"]) {
    assert.deepEqual(fs.readFileSync(fixture(id)), expected);
  }
});

for (const { yaml, keys, kept, warnings } of settings) {
  test("one effect per label · " + yaml, () => {
    nav.resetRelationsCloseLabelsConfigCache();
    cycler.resetRelationSuccessorLabelsCache();
    const options = {
      configPath: "/test/config.yml", warn() {}, parseYaml: parseRelationConfigYaml,
      fsModule: { statSync: () => ({ mtimeMs: 1, size: yaml.length }), readFileSync: () => yaml },
    };
    const parsed = parseRelationConfigYaml(yaml);
    assert.deepEqual([...h.closeAfterPolicy(parsed).labels], keys);
    for (const [reader, config] of [[nav, nav.loadRelationsCloseLabels(options)], [cycler, cycler.loadRelationSuccessorLabels(options)]]) {
      assert.deepEqual(config.closeAfter.keys, keys);
      assert.equal(config.warnings.length, warnings);
      for (const key of keys) assert.equal(reader.relationLabelEffectForKey(key, config), "closeAfter");
      for (const name of kept || []) {
        const field = name === "agent_wait_labels" ? "agentWait" : name.split("_")[0];
        assert.ok(config[field].keys.includes("closed after"), name);
      }
    }
  });
}

function indexed(notes, config = defaults.config) {
  const vault = createInMemoryObsidianApp(notes);
  const ledger = new Ledger();
  ledger.app = vault.app;
  ledger.initializeRelationIndex();
  ledger.agentWaitsRuleMemo = { after: h.closeAfterPolicy(parseRelationConfigYaml(config)) };
  for (const [path, text] of Object.entries(notes)) {
    ledger.relationIndexFiles.set(path, h.parseTaskRelationFile(text, path));
  }
  ledger.publishRelationIndex(true);
  const api = ledger.closeAfterApi();
  vault.app.plugins.plugins["bob-ledger-tools"].api.closeAfter = api;
  return { vault, ledger, api };
}

test("mayClose uses only memory, covers the triggering vectors and follows replaced tasks", () => {
  for (const vector of vectors) {
    if (!vector.closed.length && !Object.keys(vector.held).length) continue;
    const { api, ledger } = indexed(vector.notes, vector.config);
    const events = vector.events.map((ref) => {
      const [path, line] = ref.split(":");
      const blockId = vector.notes[path].split("\n")[line - 1].match(/\^([\w-]+)$/)?.[1];
      return { path, blockId };
    });
    ledger.app = null;
    ledger.flushRelationIndexPublish = () => assert.fail("no republish");
    assert.equal(api.mayClose(events), true, vector.id);
  }
  const { ledger, api } = indexed(example("CA12").notes);
  assert.equal(api.mayClose([{ path: "next.md", blockId: "unknown" }]), false);
  ledger.relationIndexState.ready = false;
  assert.equal(api.mayClose([root]), true);
  assert.equal(indexed(first.notes, "{}").api.mayClose([root]), false);
  assert.equal(indexed(example("CA41").notes).api.mayClose([root]), false);
});

test("closing hints only at open tasks whose one close-after link points at the finished task", () => {
  const hints = (notes, tasks = [root], config) => {
    const { ledger, api } = indexed(notes, config);
    ledger.app = null;
    ledger.flushRelationIndexPublish = () => assert.fail("no republish");
    ledger.taskRelateSpawn = () => assert.fail("no process");
    return { ledger, api, rows: api.closing(tasks) };
  };
  const report = (links, { mark = " ", id = " ^r" } = {}) => ({
    "work.md": "- [ ] #task Build it ^build\n- [ ] #task Test it ^test",
    [reportPath]: [`- [${mark}] #task Some report${id}`, "\t- 🪢 **LINKS:** " + links].join("\n"),
  });
  const link = (block, words = "closed after") => `${words} [[work#^${block}]]`;
  const found = [{ path: reportPath, blockId: "r" }];

  const known = hints(first.notes);
  assert.deepEqual(known.rows, found);
  assert.deepEqual(hints(report(link("build"))).rows, found);
  assert.deepEqual(hints(report(link("build") + " • " + link("test", "see also"))).rows, found, "a plain link beside it");
  assert.deepEqual(hints(report(link("build", "see also"))).rows, [], "a plain link");
  assert.deepEqual(hints(report(link("build") + " • " + link("test"))).rows, [], "two close-after links");
  assert.deepEqual(hints(report(link("build") + " • " + link("gone"))).rows, [], "one of them unresolved");
  for (const mark of ["x", "-"]) assert.deepEqual(hints(report(link("build"), { mark })).rows, [], "closed");
  assert.deepEqual(hints(report(link("build"), { id: "" })).rows, [], "no block ID");
  for (const blockId of ["build", "v2"]) {
    assert.deepEqual(hints(example("CA10").notes, [{ path: "work.md", blockId }]).rows, [], "a replaced task");
  }
  assert.deepEqual(hints(first.notes, [root], "{}").rows, [], "the rule is off");
  assert.deepEqual(hints(first.notes, [{ path: "work.md" }, null]).rows, []);
  assert.deepEqual(known.api.closing(), []);

  known.ledger.relationIndexState.ready = false;
  assert.deepEqual(known.api.closing([root]), [], "a cold index");
  known.ledger.relationIndexState.ready = true;
  known.ledger.agentWaitsRuleMemo = null;
  assert.deepEqual(known.api.closing([root]), [], "no cached labels");
});

function setup({ source = "- [ ] #task Build it ^build", active = root.path, line = 0, extra = {} } = {}) {
  notices.length = 0;
  const notes = { ...first.notes, [root.path]: source, ...extra };
  const { ledger, vault, api } = indexed(notes);
  const editor = createTextEditor(notes[active], { line, ch: 4 });
  const plugin = new TaskStatusCyclerPlugin();
  const { file, view } = attachActiveMarkdownView(plugin, vault, editor, active);
  installTasksCloseCommand(plugin, editor);
  const order = [];
  const clock = defaults.minute;
  plugin.getCompletionDateString = () => clock.slice(0, 10);
  plugin.getWitnessClock = () => ({ date: clock.slice(0, 10), minute: clock });
  view.getViewType = () => "markdown";
  view.save = async () => {
    order.push("save");
    await vault.app.vault.modify(file, editor.getValue());
  };
  vault.app.workspace.iterateAllLeaves = (visit) => visit({ view });
  const spawn = [];
  const post = notes[reportPath].replace(before, first.after);
  ledger.taskRelateSpawn = async (args, { decode }) => {
    spawn.push(args);
    if (args.includes("--help")) return decode("Usage: bob task close-after [OPTIONS] <TASK>...", "", 0);
    const preview = args.includes("--dry-run");
    order.push(preview ? "preview" : "apply");
    if (!preview) await vault.app.vault.modify({ path: reportPath }, post);
    return decode(JSON.stringify({
      schema_version: 1, ok: true, dry_run: preview, tasks: [root],
      closed: [row], held: [], waiting: [], message: first.message, planned_paths: [reportPath],
      applied: preview ? [] : [reportPath],
      write_images: [{ path: reportPath, before_sha256: digest(notes[reportPath]), after_sha256: digest(post) }],
    }), "", 0);
  };
  const press = (opts = {}) => plugin.runCtrlEnterTaskRowGesture({
    editor, view, activeFile: file, taskStatus: plugin.getActiveTaskStatus(editor), ...opts,
  });
  return { ledger, vault, api, plugin, order, editor, file, view, spawn, press };
}

test("preview saves, probes once per executable and applies offline with verified images", async () => {
  const f = setup();
  assert.equal(f.api.version, 1);
  assert.ok(Object.isFrozen(f.api));
  const preview = await f.api.preview(root);
  assert.equal(preview.ok, true);
  assert.equal(f.vault.getSource(reportPath), first.notes[reportPath]);
  assert.equal((await f.api.apply([root, root])).ok, true);
  assert.deepEqual(f.spawn, [
    ["task", "close-after", "--help"],
    ["task", "close-after", "--dry-run", "-f", "json", "--", "work:build"],
    ["task", "close-after", "-o", "-f", "json", "--", "work:build"],
  ]);
  assert.deepEqual(f.order, ["save", "preview", "save", "apply"]);
  f.vault.app.vault.read = async () => "concurrent edit";
  assert.equal((await f.api.apply([root])).code, "unverified");
  f.view.save = async () => { throw new Error("unsaved"); };
  assert.equal((await f.api.apply([root])).code, "save-failed");
  assert.equal(f.spawn.length, 4);
});

test("Ctrl+Enter closes once, shows Bob's words, and restores the exact line even after midnight", async () => {
  const f = setup();
  assert.equal(await f.press(), true);
  assert.match(f.editor.getValue(), /\[x\]/);
  assert.deepEqual(f.order, ["save", "apply"]);
  assert.deepEqual(notices, [first.message]);
  assert.ok(f.vault.getSource(reportPath).startsWith(first.after));
  f.plugin.getScheduleLogDateString = () => "2026-12-29";
  assert.equal(await f.press(), true);
  assert.equal(f.vault.getSource(reportPath), first.notes[reportPath]);
  assert.match(notices.at(-1), /reopened “Some report”/);
});

test("ordinary close does not even save or probe", async () => {
  const f = setup({ source: "- [ ] #task Other ^other" });
  assert.equal(await f.press(), true);
  assert.deepEqual([f.order, f.spawn, notices], [[], [], []]);
});

test("a missing command keeps the original close and names the repair", async () => {
  const f = setup();
  f.ledger.taskRelateSpawn = async (args, { decode }) => decode("", "missing", 1);
  assert.equal(await f.press(), true);
  assert.match(f.editor.getValue(), /\[x\]/);
  assert.equal(f.vault.getSource(reportPath), first.notes[reportPath]);
  assert.equal(notices.length, 1);
  assert.match(notices[0], /stayed open.*bob task close-after -- work:build/);
});

test("edited and unreceipted Done rows stay put and are named", async () => {
  for (const restart of [false, true]) {
    const f = setup();
    await f.press();
    const text = f.vault.getSource(reportPath).replace("Some report", "Some report edited");
    await f.vault.app.vault.modify({ path: reportPath }, text);
    if (restart) {
      f.plugin.closeAfterReceipts = null;
      f.ledger.relationIndexFiles.set(reportPath, h.parseTaskRelationFile(text, reportPath));
      f.ledger.publishRelationIndex(true);
    }
    await f.press();
    assert.equal(f.vault.getSource(reportPath), text);
    assert.match(notices.at(-1), /Left unchanged.*Some report/);
  }
});

test("the Took write and walk jump land before any probe, even with overlapping paint holds", async () => {
  const f = setup();
  const gate = h.createBurstRefreshCoordinator();
  f.ledger.burstRefreshCoordinator = gate;
  const jump = { path: "next.md", blockId: "next" };
  let release, releaseSecond;
  f.plugin.prepareCtrlEnterTookClose = async (_editor, _file, _status, _candidate, options) => {
    options.tookChoice = { status: "accepted", dayPath: "day.md" };
    return true;
  };
  f.plugin.settleTookCaptureAfterClose = async () => { f.order.push("took"); return { status: "bypass" }; };
  f.plugin.landSuccessorJump = async (_model, ctx) => {
    f.order.push("successors");
    ctx.successorJumpBox.jump = jump;
    return jump;
  };
  const walk = { continue: async (_origin, outcome) => {
    f.order.push(outcome.follow === jump ? "follow" : "wrong jump");
    release = gate.hold();
    releaseSecond = gate.hold();
  } };
  assert.equal(await f.press({ walk, reviewOrigin: { key: "here" } }), true);
  release();
  await flushAsyncActions();
  assert.deepEqual(f.spawn, []);
  assert.deepEqual(f.order, ["successors", "took", "follow"]);
  releaseSecond();
  await f.plugin.referenceMutationQueue;
  assert.deepEqual(f.order, ["successors", "took", "follow", "save", "apply"]);
  assert.deepEqual(notices, [first.message]);
  gate.dispose();
});

test("Alt+] Done and cancellation each send one close, and only Done finishes a report", async () => {
  for (const symbol of ["x", "-"]) {
    const f = setup();
    if (symbol === "-") {
      f.ledger.taskRelateSpawn = async (args, { decode }) => {
        if (args.includes("--help")) return decode("bob task close-after", "", 0);
        f.order.push("cancel");
        return decode(JSON.stringify({
          schema_version: 1, ok: true, dry_run: false, tasks: [root], closed: [],
          held: [{ ...row, reason: "canceled" }], waiting: [], message: example("CA9").message,
          planned_paths: [], applied: [], write_images: [],
        }), "", 0);
      };
    }
    assert.equal(f.plugin.writeCycledLocalTask(f.editor, f.view, f.plugin.getActiveTaskStatus(f.editor), symbol), true);
    await flushAsyncActions();
    await f.plugin.referenceMutationQueue;
    assert.deepEqual(f.order, ["save", symbol === "x" ? "apply" : "cancel"]);
    assert.deepEqual(notices, [symbol === "x" ? first.message : example("CA9").message]);
    if (symbol === "-") assert.equal(f.vault.getSource(reportPath), first.notes[reportPath]);
  }
});

test("mixed status cycles and their successor verdicts use one de-duplicated call", async () => {
  const f = setup();
  const other = { path: "work.md", blockId: "other" };
  f.plugin.planSuccessorsAndAgentStarts = async () => ({
    unblocked: [], resolved: [{ path: "work.md", blockId: "verdict" }],
  });
  await f.plugin.finalizeCycledClosedTasks([
    { identity: root, symbol: "x" }, { identity: other, symbol: "-" }, { identity: root, symbol: "x" },
  ]);
  assert.deepEqual(f.order, ["save", "apply"]);
  assert.deepEqual(f.spawn.at(-1).slice(-3), ["work:build", "work:verdict", "work:other"]);
  assert.ok(f.vault.getSource(reportPath).startsWith(first.after));
  await f.plugin.consumeSuccessorReopenReceipt([other]);
  assert.ok(f.vault.getSource(reportPath).startsWith(first.after));
  await f.plugin.consumeSuccessorReopenReceipt([root]);
  assert.equal(f.vault.getSource(reportPath), first.notes[reportPath]);
});

test("recurring Done commits its next occurrence and then closes waiting tasks once", async () => {
  const f = setup({ source: "- [ ] #task Build it [repeat:: every day] [due:: 2026-12-28] ^build" });
  const ledgerApi = f.vault.app.plugins.plugins["bob-ledger-tools"].api;
  ledgerApi.taskRecur = h.createTaskRecurApi(f.ledger);
  ledgerApi.taskSettle = f.ledger.taskSettleApi();
  assert.equal(await f.press(), true);
  assert.match(f.editor.getValue(), /2026-12-29/);
  assert.deepEqual(f.order, ["save", "apply"]);
  assert.ok(f.vault.getSource(reportPath).startsWith(first.after));
});

test("a Pomodoro and its selected embedded link each finish the report once", async () => {
  for (const link of [false, true]) {
    const f = setup({
      active: "Daily.md", line: link ? 2 : 1,
      extra: { "Daily.md": "## Pomodoros\n- [ ] () — BUILD\n\t- ![[work#^build]]" },
    });
    f.plugin.scheduleCenterEditorLineInView = () => {};
    if (link) {
      f.editor.setCursor(2, 10);
      const result = await f.plugin.handleActiveTaskBlockLinkOpenDone(f.editor, f.file);
      assert.equal(result.changed, true);
    } else {
      assert.equal(await f.plugin.completeActivePomodoroTask(f.editor, f.file, { pomodoroLine: 1 }), true);
    }
    assert.match(f.vault.getSource(root.path), /\[x\]/);
    assert.deepEqual(f.order, ["save", "apply"]);
    assert.ok(f.vault.getSource(reportPath).startsWith(first.after));
  }
});

test("the original waits quietly, then its replacement closes the report", async () => {
  const notes = example("CA10").notes;
  const f = setup({ extra: notes });
  const spawn = f.ledger.taskRelateSpawn;
  f.ledger.taskRelateSpawn = async (args, opts) => {
    if (!args.includes("work:build")) return spawn(args, opts);
    return { ok: true, report: { dry_run: false, closed: [], waiting: [row], message: "",
      planned_paths: [], applied: [], write_images: [] } };
  };
  await f.plugin.finalizeClosedTasks([root]);
  assert.equal(f.vault.getSource(reportPath), notes[reportPath]);
  assert.deepEqual(notices, []);
  f.editor.setCursor(2, 4);
  assert.equal(await f.press(), true);
  assert.deepEqual(f.order, ["save", "save", "apply"]);
  assert.equal(f.spawn.at(-1).at(-1), "work:v2");
  assert.ok(f.vault.getSource(reportPath).startsWith(first.after));
});

test("an ID-less waiting task can be restored only on its recorded line in the open editor", async () => {
  const { notes, after } = example("CA8");
  const original = notes[root.path];
  const before = original.split("\n")[1];
  for (const prefix of ["", "# Moved\n"]) {
    const f = setup({ source: prefix + original.replace(before, after) });
    f.plugin.rememberCloseAfter([root], [{ ...row, path: root.path, block_id: null, line: 2, before, after }], f.api);
    await f.plugin.consumeSuccessorReopenReceipt([root], { activePath: root.path, editor: f.editor });
    assert.equal(f.editor.getValue(), prefix ? prefix + original.replace(before, after) : original);
    assert.match(notices.at(-1), prefix ? /Left unchanged.*Some report/ : /reopened.*Some report/);
  }
});

test("undo follows a moved report with a unique ID and refuses an ambiguous one", async () => {
  for (const prefix of ["# Moved\n", "- [ ] #task Conflicting ID ^r\n"]) {
    const f = setup();
    await f.press();
    const moved = prefix + f.vault.getSource(reportPath);
    await f.vault.app.vault.modify({ path: reportPath }, moved);
    await f.press();
    const duplicate = prefix.includes("^r");
    assert.equal(f.vault.getSource(reportPath), duplicate ? moved : prefix + first.notes[reportPath]);
    assert.match(notices.at(-1), duplicate ? /Left unchanged.*Some report/ : /reopened.*Some report/);
  }
});
