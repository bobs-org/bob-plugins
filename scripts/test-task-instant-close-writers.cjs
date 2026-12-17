// Plugin local close writers (task birth and close minutes, bob-cli-y6): the
// cycler's local fallback, transcluded closes, `completeTaskLineText`, the
// successor offer close, relation complete and cancel, and the nav cancel
// batch callers write `[closed_at:: M]` beside the close date they write,
// from the gesture's one clock sample, only where the bob-ledger-tools
// resolver accepts it; every reopen strips it. Each written line is checked
// through the real `taskInstants` resolver. Without the resolver, on another
// day, or on a recurring line the bytes are exactly today's.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin,
  createInMemoryObsidianApp,
  createTextEditor,
  helpers: cycler,
} = require("./task-status-cycler-harness.cjs");
const {
  NavigationHotkeysPlugin,
  TransactionEditor,
  helpers: nav,
} = require("./navigation-hotkeys-harness.cjs");
const { helpers: ledger } = require("./ledger-tools-harness.cjs");

const api = ledger.createTaskInstantsApi();
const D = "2026-12-15";
const M = "2026-12-15T19:42";
const STAMP = "2026-12-15 19:42";
const YESTERDAY = "2026-12-14";
const LINE = "- [ ] #task Ship it [created::2026-12-01] ^ship";

function ledgerPlugins(extra = {}) {
  return { plugins: { "bob-ledger-tools": { api: { version: 3, taskInstants: api } }, ...extra } };
}

function assertClosed(line, status, minute = M, date = D) {
  const resolved = api.resolve(line);
  assert.deepEqual(resolved.issues, [], `${JSON.stringify(line)} resolves cleanly`);
  assert.deepEqual(resolved.closed, { status, date, minute }, `${JSON.stringify(line)} carries the close minute`);
}

function assertDateOnly(line) {
  assert.doesNotMatch(line, /closed_at/, `${JSON.stringify(line)} stays date-only`);
}

// --- Cycler local writers ---------------------------------------------------

function cyclerPlugin({ withLedger = true, date = D, minute = M } = {}) {
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = withLedger ? { plugins: ledgerPlugins() } : { plugins: { plugins: {} } };
  plugin.getCompletionDateString = () => date;
  plugin.getWitnessClock = () => ({ date: minute.slice(0, 10), minute });
  return plugin;
}

function localClose(plugin, line, symbol, cursor = { line: 0, ch: 7 }) {
  const editor = createTextEditor(line, cursor);
  const status = cycler.getTaskStatusForLine(line, 0);
  assert.equal(plugin.setActiveCheckboxStatusLocalWithTaskMetadata(editor, status, symbol), true);
  return { line: editor.getLine(0), cursor: editor.getCursor() };
}

test("the local fallback Done and Cancel write the witnessed closed_at; the cursor is unchanged", () => {
  const done = localClose(cyclerPlugin(), LINE, "x");
  assert.equal(done.line, "- [x] #task Ship it [closed_at:: 2026-12-15T19:42] [created::2026-12-01]  [completion:: 2026-12-15] ^ship");
  assertClosed(done.line, "done");
  const cancelled = localClose(cyclerPlugin(), LINE, "-");
  assertClosed(cancelled.line, "cancelled");

  // Without bob-ledger-tools: the legacy bytes, and the same cursor.
  for (const symbol of ["x", "-"]) {
    const legacy = localClose(cyclerPlugin({ withLedger: false }), LINE, symbol);
    assert.equal(legacy.line, cycler.rewriteTaskLineForLocalFallback(LINE, symbol, D), symbol);
    assertDateOnly(legacy.line);
    assert.deepEqual((symbol === "x" ? done : cancelled).cursor, legacy.cursor, `${symbol} cursor`);
  }
});

test("the local fallback stays date-only on another day and refuses recurring closes", () => {
  const backdated = localClose(cyclerPlugin({ date: YESTERDAY }), LINE, "x");
  assert.equal(backdated.line, cycler.rewriteTaskLineForLocalFallback(LINE, "x", YESTERDAY));
  // A recurring Done or Cancel byte comes only from taskRecur's planner
  // (bob-cli-105.9): the local writers refuse and leave the line alone.
  for (const recurring of [
    "- [ ] #task Water [repeat:: every day] ^w",
    "- [ ] #task Water (repeat:: every day) ^w",
    "- [ ] #task Water 🔁 every day ^w",
  ]) {
    for (const symbol of ["x", "-"]) {
      const editor = createTextEditor(recurring, { line: 0, ch: 7 });
      const status = cycler.getTaskStatusForLine(recurring, 0);
      assert.equal(
        cyclerPlugin().setActiveCheckboxStatusLocalWithTaskMetadata(editor, status, symbol),
        false,
        `${recurring} ${symbol}`,
      );
      assert.equal(editor.getLine(0), recurring);
      assert.equal(cycler.rewriteTaskLineForLocalFallback(recurring, symbol, D), null);
    }
  }
});

test("reopens strip closed_at and a re-close replaces a stale minute", () => {
  const done = localClose(cyclerPlugin(), LINE, "x").line;
  for (const symbol of [" ", "/", "*"]) {
    const reopened = localClose(cyclerPlugin(), done, symbol).line;
    assertDateOnly(reopened);
    assert.equal(api.resolve(reopened).issues.length, 0, symbol);
  }
  const yesterday = "- [-] #task Ship it [closed_at:: 2026-12-14T08:00] [created::2026-12-01] [cancelled:: 2026-12-14] ^ship";
  assertClosed(localClose(cyclerPlugin(), yesterday, "x").line, "done");
  // A date-only re-close never keeps a minute from the earlier close.
  assertDateOnly(localClose(cyclerPlugin({ withLedger: false }), yesterday, "x").line);
});

test("transcluded closes write the same witnessed closed_at", () => {
  const next = cyclerPlugin().getNextTranscludedTaskLineText(LINE, 0, "ship");
  assertClosed(next, "done");
  const legacy = cyclerPlugin({ withLedger: false }).getNextTranscludedTaskLineText(LINE, 0, "ship");
  assert.equal(legacy, cycler.rewriteTaskLineForLocalFallback(LINE, "x", D));
  const forced = cyclerPlugin().getNextTranscludedTaskLineText(LINE, 0, "ship", "-", { allowAnyStatus: true });
  assertClosed(forced, "cancelled");
  const reopened = cyclerPlugin().getNextTranscludedTaskLineText(next, 0, "ship");
  assertDateOnly(reopened);
});

test("completeTaskLineText: a given minute is used, null is date-only, absent samples the clock", () => {
  const plugin = cyclerPlugin({ minute: "2026-12-15T08:03" });
  const given = plugin.completeTaskLineText(LINE, { date: D, minute: M });
  assert.equal(given.ok, true);
  assertClosed(given.lineText, "done");
  const sampled = plugin.completeTaskLineText(LINE, { date: D });
  assertClosed(sampled.lineText, "done", "2026-12-15T08:03");
  const dateOnly = plugin.completeTaskLineText(LINE, { date: D, minute: null });
  assert.equal(dateOnly.lineText, cycler.rewriteTaskLineAsDone(LINE, D));
  // The minute must fall on the close date.
  assertDateOnly(plugin.completeTaskLineText(LINE, { date: YESTERDAY }).lineText);
  assertDateOnly(plugin.completeTaskLineText(LINE, { date: D, minute: "2026-12-14T19:42" }).lineText);
  // Without ledger-tools the legacy bytes.
  assert.equal(
    cyclerPlugin({ withLedger: false }).completeTaskLineText(LINE, { date: D, minute: M }).lineText,
    cycler.rewriteTaskLineAsDone(LINE, D),
  );
  // Recurring lines are refused and closed lines keep their date untouched.
  const recurring = plugin.completeTaskLineText("- [ ] #task Water [repeat:: every day]", { date: D, minute: M });
  assert.equal(recurring.ok, false);
  const kept = "- [x] #task Done [completion:: 2026-12-01] ^d";
  assert.deepEqual(plugin.completeTaskLineText(kept, { date: D, minute: M }), { ok: true, unchanged: true, lineText: kept });
});

// --- Successor offer close --------------------------------------------------

function offerCloseSetup(source, { withLedger = true } = {}) {
  const harness = createInMemoryObsidianApp({ "Tasks.md": source });
  const plugin = new TaskStatusCyclerPlugin();
  plugin.app = harness.app;
  plugin.getWitnessClock = () => ({ date: "2026-12-15", minute: "2026-12-15T23:59" });
  const host = { getTaskInstantsApi: () => (withLedger ? api : null) };
  const cancelApi = nav.createCancelApi(host);
  harness.app.plugins.plugins["bob-navigation-hotkeys"] = {
    api: { cancel: cancelApi, successors: { version: 4, pick() {} } },
  };
  if (withLedger) harness.app.plugins.plugins["bob-ledger-tools"] = { api: { version: 3, taskInstants: api } };
  const tasks = cycler.tasksFromDocuments([{ path: "Tasks.md", text: source }]);
  const offersByKey = new Map();
  for (const task of tasks) {
    const key = `Tasks.md#^${task.blockId}`;
    offersByKey.set(key, {
      key, text: task.text, notePath: "Tasks.md", status: task.status,
      group: "hand_off", line: task.line, task, noteText: source,
    });
  }
  const lines = source.split("\n");
  const expectedLines = new Map([...offersByKey].map(([key, offer]) => [key, lines[offer.line]]));
  return { harness, plugin, offersByKey, expectedLines };
}

async function applyOfferCloses(setup, source, context) {
  return setup.plugin.enqueueTaskReferenceMutation(() => setup.plugin.applyOfferClosesNow({
    closes: [
      { key: "Tasks.md#^a", outcome: "done" },
      { key: "Tasks.md#^b", outcome: "cancelled", reason: "obsolete" },
    ],
    offers: [...setup.offersByKey.values()],
    offersByKey: setup.offersByKey,
    expectedLines: setup.expectedLines,
    noteTexts: new Map([["Tasks.md", source]]),
    context: {
      dailyBefore: [], dailyAfter: [], dailyPath: "", dependencySnapshotAvailable: true,
      markUnblockedLine: (line) => line, noteTexts: new Map([["Tasks.md", source]]),
      ...context,
    },
  }));
}

test("offer-close Done and Cancel rows share the gesture stamp's minute", async () => {
  const source = "- [ ] #task A ^a\n- [ ] #task B ^b\n";
  const setup = offerCloseSetup(source);
  const res = await applyOfferCloses(setup, source, { today: D, stamp: STAMP });
  assert.equal(res.offer_closes.length, 2);
  assert.equal(res.offer_close_refused, null);
  const final = setup.harness.getSource("Tasks.md").split("\n");
  assert.equal(final[0], "- [x] #task A [closed_at:: 2026-12-15T19:42] [completion:: 2026-12-15] ^a");
  assertClosed(final[0], "done");
  assertClosed(final[1], "cancelled");
  assert.match(final.join("\n"), /\*2026-12-15 19:42\* — obsolete/);
  // The identity audit reads the stamped after-lines back.
  assert.equal(res.resolved.find((entry) => entry.key === "Tasks.md#^a").afterLine, final[0]);
  assert.equal(res.resolved.find((entry) => entry.key === "Tasks.md#^b").afterLine, final[1]);
});

test("offer closes stay date-only without ledger-tools or on another day", async () => {
  const source = "- [ ] #task A ^a\n- [ ] #task B ^b\n";
  const missing = offerCloseSetup(source, { withLedger: false });
  await applyOfferCloses(missing, source, { today: D, stamp: STAMP });
  const legacy = missing.harness.getSource("Tasks.md");
  assertDateOnly(legacy);
  assert.match(legacy, /^- \[x\] #task A {2}\[completion:: 2026-12-15\] \^a$/m);
  assert.match(legacy, /^- \[-\] #task B \[cancelled:: 2026-12-15\] \^b$/m);

  const backdated = offerCloseSetup(source);
  const res = await applyOfferCloses(backdated, source, { today: YESTERDAY, stamp: STAMP });
  assert.equal(res.offer_closes.length, 2);
  assertDateOnly(backdated.harness.getSource("Tasks.md"));
});

// --- Relation complete and cancel ------------------------------------------

function relationHarness(notes, { withLedger = true } = {}) {
  const store = new Map(Object.entries(notes));
  const cyclerPluginForApi = new TaskStatusCyclerPlugin();
  cyclerPluginForApi.app = { plugins: withLedger ? ledgerPlugins() : { plugins: {} } };
  cyclerPluginForApi.getCompletionDateString = () => D;
  cyclerPluginForApi.getWitnessClock = () => ({ date: D, minute: "2026-12-15T23:59" });
  const cyclerApi = {
    version: 3,
    completeTaskLineText: (line, options) => cyclerPluginForApi.completeTaskLineText(line, options),
    finalizeClosedTasks: async () => ({
      reopened: 0, retired: 0, recoveryFailures: [], retirementFailures: [], successors: null, successorNotice: null,
    }),
    recoverBlockedDependents: async () => ({ reopened: 0, failures: [] }),
  };
  const plugin = new NavigationHotkeysPlugin();
  const pluginsById = { "task-status-cycler": { api: cyclerApi } };
  if (withLedger) pluginsById["bob-ledger-tools"] = { api: { version: 3, taskInstants: api } };
  plugin.app = {
    vault: {
      getMarkdownFiles: () => [...store.keys()].map((entry) => ({ path: entry })),
      getAbstractFileByPath: (entry) => (store.has(entry) ? { path: entry } : null),
      cachedRead: async (file) => String(store.get(file.path) || ""),
      read: async (file) => String(store.get(file.path) || ""),
      process: async (file, transform) => store.set(file.path, String(transform(String(store.get(file.path) || "")))),
    },
    metadataCache: {
      getFirstLinkpathDest: (linkpath) => {
        const wanted = `${String(linkpath || "").replace(/\.md$/i, "")}.md`;
        return store.has(wanted) ? { path: wanted } : null;
      },
    },
    workspace: { getLeavesOfType: () => [], getActiveFile: () => null },
    plugins: { plugins: pluginsById },
  };
  return { plugin, store };
}

function relationArgs(label, extra = {}) {
  return {
    sources: [{ path: "Tasks.md", line: 0, blockId: "source" }],
    add: [{ path: "Tasks.md", blockId: "target", label }],
    remove: [],
    relabel: [],
    today: new Date(2026, 11, 15),
    cancelDate: D,
    cancelStamp: STAMP,
    linkedFromLinesEnabled: false,
    cancelLabels: ["duplicate of"],
    completeLabels: ["implemented by"],
    ...extra,
  };
}

test("relation complete writes the gesture stamp's minute and its post-checks pass", async () => {
  const source = "- [ ] #task Source ^source\n- [ ] #task Target ^target";
  const { plugin, store } = relationHarness({ "Tasks.md": source });
  const outcome = await plugin.applyRelationEdit(relationArgs("implemented by"));
  assert.equal(outcome.ok, true);
  const written = store.get("Tasks.md").split("\n")[0];
  assertClosed(written, "done");

  const legacy = relationHarness({ "Tasks.md": source }, { withLedger: false });
  assert.equal((await legacy.plugin.applyRelationEdit(relationArgs("implemented by"))).ok, true);
  assertDateOnly(legacy.store.get("Tasks.md"));
  assert.equal(written.replace(" [closed_at:: 2026-12-15T19:42]", "").replace(" [completion::", "  [completion::"), legacy.store.get("Tasks.md").split("\n")[0]);

  // A stamp on another day leaves the cycler's own sample, which must match too.
  const other = relationHarness({ "Tasks.md": source });
  assert.equal((await other.plugin.applyRelationEdit(relationArgs("implemented by", { cancelStamp: "2026-12-14 19:42" }))).ok, true);
  assertDateOnly(other.store.get("Tasks.md"));
});

test("completeTaskLineForRelation passes the stamp minute, or omits it so the cycler samples", () => {
  const seen = [];
  const fake = {
    completeTaskLineText(line, options) {
      seen.push(options);
      return { ok: true, unchanged: false, lineText: cycler.rewriteTaskLineAsDone(line, options.date) };
    },
  };
  assert.equal(nav.completeTaskLineForRelation(fake, LINE, D, "ship", STAMP).ok, true);
  assert.equal(nav.completeTaskLineForRelation(fake, LINE, D, "ship").ok, true);
  assert.deepEqual(seen, [{ date: D, minute: M }, { date: D }]);
  assert.equal(Object.prototype.hasOwnProperty.call(seen[1], "minute"), false);
  // The post-checks accept a stamped after-line.
  const stamped = {
    completeTaskLineText: (line) => ({
      ok: true,
      unchanged: false,
      lineText: cycler.rewriteTaskLineAsDone(line, D, { closeMinute: M, placeInstant: cycler.taskInstantPlacer(api) }),
    }),
  };
  const result = nav.completeTaskLineForRelation(stamped, LINE, D, "ship", STAMP);
  assert.equal(result.ok, true);
  assertClosed(result.lineText, "done");
});

test("relation cancel writes the gesture stamp's minute beside its cancel date", async () => {
  const source = "- [ ] #task Source ^source\n- [ ] #task Target ^target";
  const { plugin, store } = relationHarness({ "Tasks.md": source });
  const outcome = await plugin.applyRelationEdit(relationArgs("duplicate of"));
  assert.equal(outcome.ok, true);
  const written = store.get("Tasks.md").split("\n")[0];
  assertClosed(written, "cancelled");

  const legacy = relationHarness({ "Tasks.md": source }, { withLedger: false });
  assert.equal((await legacy.plugin.applyRelationEdit(relationArgs("duplicate of"))).ok, true);
  assertDateOnly(legacy.store.get("Tasks.md"));
  assert.match(legacy.store.get("Tasks.md"), /^- \[-\] #task Source \[cancelled:: 2026-12-15\] \^source$/m);
});

// --- Nav cancel batch callers ----------------------------------------------

test("every nav cancel batch caller passes the resolver's placer", () => {
  const srcDir = path.join(__dirname, "..", "plugins", "bob-navigation-hotkeys", "src");
  const callers = [];
  for (const file of fs.readdirSync(srcDir).filter((name) => name.endsWith(".js")).sort()) {
    const text = fs.readFileSync(path.join(srcDir, file), "utf8");
    for (const match of text.matchAll(/planTaskCancelBatch\(/g)) {
      if (/function\s+$/.test(text.slice(Math.max(0, match.index - 9), match.index))) continue;
      const call = text.slice(match.index, text.indexOf(");", match.index));
      callers.push(file);
      assert.match(call, /placeInstant/, `${file} passes placeInstant to planTaskCancelBatch`);
    }
  }
  assert.deepEqual([...new Set(callers)], [
    "070-recommended-roll-batch.js",
    "540-plugin-decay-picker-and-cancel.js",
    "550-plugin-cancel-and-counted-property.js",
    "596-relation-cancel-compose.js",
    "713-nav-offer-close-apis.js",
  ]);
  const roll = (file) => fs.readFileSync(path.join(srcDir, file), "utf8");
  for (const file of ["560-plugin-counted-priority-and-roll.js", "570-plugin-link-roll-and-schedule.js"]) {
    const text = roll(file);
    const at = text.indexOf("planRecommendedRollBatch(");
    assert.match(text.slice(at, text.indexOf(");", at)), /placeInstant: navTaskInstantPlacer\(this\)/, file);
  }
});

test("the editor cancel (decay picker cancel and Drop) writes closed_at from its stamp", async () => {
  const run = async (withLedger, cancelOptions = {}) => {
    const editor = new TransactionEditor(LINE, { line: 0, ch: 9 });
    const plugin = new NavigationHotkeysPlugin();
    plugin.app = {
      plugins: withLedger ? ledgerPlugins() : { plugins: {} },
      workspace: { getActiveFile: () => ({ path: "Tasks.md" }), getLeavesOfType: () => [] },
      vault: { getAbstractFileByPath: () => null },
    };
    plugin.getActiveMarkdownView = () => ({ editor, file: { path: "Tasks.md" } });
    const picker = {
      editor, cursor: { line: 0, ch: 9 }, filePath: "Tasks.md", lineText: LINE,
      fixedWorkLogNow: new Date(2026, 11, 15, 19, 42),
    };
    const ok = await plugin.applyTaskCancelFromPicker(picker, { reason: "stale", ...cancelOptions });
    assert.equal(ok, true);
    return editor;
  };
  const stamped = await run(true);
  const lines = stamped.getValue().split("\n");
  assertClosed(lines[0], "cancelled");
  assert.match(stamped.getValue(), /\*2026-12-15 19:42\* — stale/);
  const legacy = await run(false);
  assertDateOnly(legacy.getValue());
  assert.equal(legacy.getValue().split("\n")[0], "- [-] #task Ship it [created::2026-12-01] [cancelled:: 2026-12-15] ^ship");
  assert.deepEqual(stamped.getCursor(), legacy.getCursor());
  // A decay Drop's Rotten log stamp is the cancel's stamp, and so its minute.
  const dropped = await run(true, { rottenLogStampText: "2026-12-15 08:03", rottenLogBody: "rotten" });
  assertClosed(dropped.getValue().split("\n")[0], "cancelled", "2026-12-15T08:03");
});

test("the recommended roll's cancel writes closed_at only with the placer", () => {
  const content = "- [ ] #task Ship it [priority:: lowest] [scheduled:: 2026-12-01] ^a1";
  const property = { name: "priority", values: "priority" };
  const session = { valid: true, explicit: true, targets: [{ line: 0, rawLine: content }] };
  const byLine = new Map([[0, { kind: "cancel", level: 4, streak: 1 }]]);
  const plan = (details) => nav.planRecommendedRollBatch(content, session, byLine, {
    property, dateText: D, baseDate: new Date(2026, 11, 15), stampText: STAMP, ...details,
  });
  const stamped = plan({ placeInstant: nav.taskInstantPlacer(api) });
  assert.equal(stamped.valid, true);
  assertClosed(stamped.content.split("\n")[0], "cancelled");
  const legacy = plan({});
  assertDateOnly(legacy.content);
  assert.equal(stamped.content.replace(" [closed_at:: 2026-12-15T19:42]", ""), legacy.content);
});

test("the offer-close cancel API writes closed_at with its host's resolver", () => {
  const content = LINE;
  const targets = [{ line: 0, rawLine: LINE }];
  const stamped = nav.createCancelApi({ getTaskInstantsApi: () => api }).planCancel(content, targets, { date: D, stamp: STAMP, reason: "" });
  assertClosed(stamped.content.split("\n")[0], "cancelled");
  for (const host of [undefined, null, {}, { getTaskInstantsApi: () => null }]) {
    const legacy = nav.createCancelApi(host).planCancel(content, targets, { date: D, stamp: STAMP, reason: "" });
    assertDateOnly(legacy.content);
  }
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = { plugins: ledgerPlugins() };
  assert.equal(nav.navTaskInstantPlacer(plugin)(stamped.content.split("\n")[0], "closed_at", M), stamped.content.split("\n")[0]);
  assert.equal(nav.navTaskInstantPlacer(null), null);
});
