// The built ledger-tools bundle must match bob-cli's recurrence vectors.
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const vectors = require("../plugins/bob-ledger-tools/scripts/fixtures/task_recur/rule_vectors.json");
const ids = require("../plugins/bob-ledger-tools/scripts/fixtures/task_recur/id_vectors.json");
const spawnVectors = require("../plugins/bob-ledger-tools/scripts/fixtures/task_recur/spawn_vectors.json");
const lifecycleVectors = require("../plugins/bob-ledger-tools/scripts/fixtures/task_recur/lifecycle_vectors.json");

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return { MarkdownRenderChild: EmptyClass, MarkdownView: EmptyClass, Notice: EmptyClass, Plugin: EmptyClass, normalizePath: (value) => value, parseYaml: () => ({}) };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: class EditorView {}, keymap: { of: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const helpers = LedgerToolsPlugin.helpers;
Module._load = originalLoad;

function datesOf(testCase) {
  return { start: testCase.start || null, scheduled: testCase.scheduled || null, due: testCase.due || null };
}

test("recurrence rules and date math match every canonical vector", () => {
  assert.equal(vectors.schema_version, 1);
  assert.ok(vectors.cases.length > 0);
  for (const testCase of vectors.cases) {
    const dates = datesOf(testCase);
    if (testCase.kind === "next") {
      const result = helpers.taskRecurNextDates(testCase.rule, dates, testCase.gesture);
      assert.equal(result.ok, true, testCase.name);
      assert.deepEqual(result.dates, testCase.expected, testCase.name);
    } else if (testCase.kind === "upcoming") {
      const result = helpers.taskRecurUpcoming(testCase.rule, dates, testCase.gesture, testCase.n);
      assert.equal(result.ok, true, testCase.name);
      assert.deepEqual(result.runs, testCase.expected_runs, testCase.name);
    } else if (testCase.kind === "fast_forward") {
      const result = helpers.taskRecurFirstOnOrAfter(testCase.rule, dates, testCase.day);
      assert.equal(result.ok, true, testCase.name);
      assert.deepEqual(result.dates, testCase.expected, testCase.name);
    } else if (testCase.kind === "refusal") {
      if (testCase.bob_expects === "undated") {
        const result = helpers.taskRecurNextDates(testCase.rule, dates, testCase.gesture);
        assert.equal(result.ok, false, testCase.name);
        assert.equal(result.kind, "undated", testCase.name);
        assert.match(result.message, new RegExp(testCase.rule.trim().replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")), testCase.name);
      } else {
        assert.equal(helpers.taskRecurParseRule(testCase.rule), null, testCase.name);
      }
    } else assert.fail(`${testCase.name}: unknown vector kind ${testCase.kind}`);
  }
});

test("rule spelling, shorthand, and labels follow bob's grammar", () => {
  for (const [input, expected] of [
    ["every day", "every day"], ["EVERY 3 WEEKS WHEN DONE", "every 3 weeks when done"],
    ["every Sunday", "every week on Sunday"], ["  every   month  on   the  1st  ", "every month on the 1st"],
    ["every April and December on the 1st and 24th", "every April and December on the 1st and 24th"],
  ]) assert.equal(helpers.taskRecurParseRule(input).canonical, expected, input);
  for (const input of ["weekly", "every", "every seven weeks", "every 0 days", "every week on Funday", "every 2 weekdays", "every 3 days on Monday", "every week on the 1st", "every year on Monday", "…"]) assert.equal(helpers.taskRecurParseRule(input), null, input);
  for (const [input, expected] of [
    ["1d", "every day"], ["28d", "every 28 days"], ["mon,fri", "every week on Monday, Friday"],
    ["weekdays!", "every weekday when done"], ["1st!", "every month on the 1st when done"],
    ["every 3 weeks when done", "every 3 weeks when done"], ["EVERY DAY", "every day"],
  ]) assert.equal(helpers.taskRecurNormalizeShorthand(input), expected, input);
  for (const input of ["", "!", "0d", "xd", "32nd", "foo", "mon, funday"]) assert.equal(helpers.taskRecurNormalizeShorthand(input), null, input);
  for (const [input, expected] of [
    ["every day", "daily"], ["every 2 weeks on Monday, Friday", "every 2 weeks · Mon, Fri"],
    ["every month on the last Friday", "monthly · last Fri"], ["every January on the 2nd Monday", "yearly · Jan 2nd Mon"],
    ["every year when done", "yearly · when done"],
  ]) assert.equal(helpers.taskRecurDescribe(input), expected, input);
});

test("occurrence IDs match the Rust-owned vectors", () => {
  assert.equal(ids.schema_version, 1);
  for (const item of ids.mint) {
    assert.equal(helpers.taskRecurMintOccurrenceId(item.description, item.existing_id, item.occurrence_date, item.used), item.expected, item.name);
  }
  for (const item of ids.is_minted) {
    assert.equal(helpers.taskRecurIsMintedOccurrenceId(item.id, item.occurrence_date), item.expected, item.id);
  }
});

function includesAll(text, fragments, label) {
  for (const fragment of fragments || []) assert.ok(text.includes(fragment), `${label} includes ${JSON.stringify(fragment)}`);
}
function omitsAll(text, fragments, label) {
  for (const fragment of fragments || []) assert.ok(!text.includes(fragment), `${label} omits ${JSON.stringify(fragment)}`);
}
function closeInput(vectorsFile, item, clock) {
  return {
    contents: item.contents,
    taskLine: item.task_line === undefined ? 0 : item.task_line,
    kind: { type: item.kind || "done", reason: item.reason || null },
    at: clock,
    autoLink: item.auto_link,
    usedIds: item.used_ids || [],
  };
}

test("recurring close planner matches all spawn vectors", () => {
  assert.equal(spawnVectors.schema_version, 1);
  for (const item of spawnVectors.cases) {
    const result = helpers.taskRecurPlanClose(closeInput(spawnVectors, item, spawnVectors.clock));
    if (item.expect.refusal) {
      assert.equal(result.ok, false, item.name);
      assert.equal(result.kind, item.expect.refusal, item.name);
      continue;
    }
    assert.equal(result.ok, true, `${item.name}: ${JSON.stringify(result)}`);
    const { postimage, summary } = result;
    for (const key of ["spawn_line", "chain_target", "minted_ids", "still_due", "skipped", "stopped", "moved_requirements", "moved_drawers", "moved_subtasks", "reset_requirements", "kept_notes", "kept_logs", "kept_stubs", "kept_once"]) {
      if (Object.prototype.hasOwnProperty.call(item.expect, key)) assert.deepEqual(summary[key], item.expect[key], `${item.name}: ${key}`);
    }
    includesAll(postimage, item.expect.contains, item.name);
    includesAll(postimage, item.expect.closed_contains, item.name);
    omitsAll(postimage, item.expect.omits, item.name);
    omitsAll(summary.spawn_line, item.expect.spawn_omits, `${item.name} spawn`);
  }
});

test("pristine reopen reversal matches the lifecycle vectors", () => {
  assert.equal(lifecycleVectors.schema_version, 1);
  for (const item of lifecycleVectors.cases) {
    const closed = helpers.taskRecurPlanClose(closeInput(lifecycleVectors, item, lifecycleVectors.clock));
    assert.equal(closed.ok, true, `${item.name}: close plan`);
    let contents = closed.postimage;
    if (item.reversal.replace_once) contents = contents.replace(item.reversal.replace_once.from, item.reversal.replace_once.to);
    const taskLine = item.task_line === undefined ? 0 : item.task_line;
    const postLines = contents.split(/\r?\n/u);
    const originalTask = helpers.taskRecurTaskRows(item.contents.split(/\r?\n/u)).find((task) => task.line === taskLine);
    const closedLine = helpers.taskRecurTaskRows(postLines)
      .find((task) => task.line >= taskLine && ["x", "X", "-"].includes(task.status) && task.description === originalTask.description)
      ?.line ?? taskLine;
    const reversal = helpers.taskRecurPlanReopenReversal({
      contents,
      closedLine,
      at: lifecycleVectors.reopen_clock,
      autoLink: item.auto_link,
      usedIds: item.used_ids || [],
    });
    assert.equal(reversal.state, item.reversal.expect, item.name);
    if (reversal.state === "pristine") {
      includesAll(reversal.postimage, item.reversal.contains, item.name);
      omitsAll(reversal.postimage, item.reversal.omits, item.name);
    }
  }
});

test("archive and config readers follow the shared v1 contract", async () => {
  assert.equal(helpers.taskRecurArchivePath("Areas/Org.md", "---\ndone_tasks: \"[[done/archive]]\"\n---\n"), "done/archive.md");
  assert.equal(helpers.taskRecurArchivePath("Areas/Org.md", "# Org\n"), "done/Areas/Org_done.md");
  assert.equal(helpers.taskRecurAutoLinkScopeFromConfig({ recur: { auto_link: "non_checklist" } }), "non_checklist");
  assert.equal(helpers.taskRecurAutoLinkScopeFromConfig({ recur: { auto_link: "bad" } }), "smart");
  const archive = { path: "done/Areas/Org_done.md" };
  const api = helpers.createTaskRecurApi({ app: { vault: {
    getAbstractFileByPath: (path) => path === archive.path ? archive : null,
    cachedRead: async (file) => file === archive ? "- [x] Past ^past\n- [ ] More ^more\n" : "",
  } } });
  assert.equal(api.version, 1);
  assert.deepEqual(await api.archiveUsedIds({ path: "Areas/Org.md", contents: "# Org\n" }), ["more", "past"]);
  for (const name of ["parseRule", "normalizeShorthand", "describe", "nextDates", "upcoming", "firstOnOrAfter", "planClose", "planReopenReversal", "mintOccurrenceId", "archiveUsedIds", "autoLinkScope", "commitClose", "commitReopenReversal", "formatCloseNotice"]) assert.equal(typeof api[name], "function", `${name} is public`);
});
