// Shared drivers for bob-cli's task TODO fixtures (TT `vectors.json`, TR
// `arming.json`).
//
// Each runner takes the ledger-tools bundle's exported twin helpers and
// drives the same projection bob-cli's own tests use
// (`src/native/task_todos/tests.rs`). The fixtures store UTF-8 byte spans;
// the twin works in UTF-16, so the projection converts per line.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const PLUGINS_DIR = path.join(__dirname, "..", "plugins");
const TASK_TODOS_FIXTURE_FILES = Object.freeze([
  "README.md",
  "vectors.json",
  "arming.json",
]);
// bob-cli's canonical fixtures, present when this checkout is a linked repo
// inside a bob-cli workspace.
const CANONICAL_DIR = resolveCanonicalDir();

function isLinkedPluginCheckout() {
  const normalized = path.resolve(__dirname).split(path.sep).join("/");
  return normalized.includes("/sase/repos/linked/");
}

// Walk up from this scripts/ directory looking for bob-cli's canonical
// fixtures. A linked checkout lives under <workspace>/sase/repos/linked/;
// a standalone plugin checkout has no bob-cli tree beside it.
function resolveCanonicalDir() {
  let dir = path.resolve(__dirname);
  for (let i = 0; i < 12; i += 1) {
    const candidate = path.join(dir, "tests", "fixtures", "task_todos");
    if (TASK_TODOS_FIXTURE_FILES.every((name) => fs.existsSync(path.join(candidate, name)))) {
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function fixtureDir(pluginId) {
  return path.join(PLUGINS_DIR, pluginId, "scripts", "fixtures", "task_todos");
}

function readFixture(pluginId, name) {
  return JSON.parse(fs.readFileSync(path.join(fixtureDir(pluginId), name), "utf8"));
}

// `source_lines` with `{repeat, times}` entries expanded, each line followed
// by the case's line ending.
function sourceOf(lines, eol) {
  const ending = eol === "crlf" ? "\r\n" : "\n";
  return lines
    .flatMap((line) => (typeof line === "string" ? [line] : Array(line.times).fill(line.repeat)))
    .map((line) => line + ending)
    .join("");
}

function optionsOf(testCase) {
  const options = {};
  if (typeof testCase.global_filter === "string") options.globalFilter = testCase.global_filter;
  if (typeof testCase.gmail_folder === "string") options.gmailFolder = testCase.gmail_folder;
  return options;
}

function itemJson(item, lines) {
  const text = lines[item.line - 1];
  const bytes = (span) => span.map((at) => Buffer.byteLength(text.slice(0, at), "utf8"));
  return {
    kind: item.kind,
    line: item.line,
    header: item.header,
    header_span: bytes(item.headerSpan),
    body_span: bytes(item.bodySpan),
    paint_spans: item.paintSpans.map(bytes),
    excerpt: item.excerpt,
  };
}

function taskJson(task, lines) {
  return {
    line: task.line,
    block_id: task.blockId,
    count: task.count,
    items: task.items.map((item) => itemJson(item, lines)),
    faded: task.faded.map((item) => itemJson(item, lines)),
  };
}

function assertTodoCase(helpers, testCase) {
  const label = `${testCase.id} ${testCase.title || ""}`;
  const source = sourceOf(testCase.source_lines, testCase.eol);
  const found = helpers.taskTodosScan(source, optionsOf(testCase));
  assert.ok(Array.isArray(found), `${label}: the scan succeeds`);
  const lines = source.split(/\r?\n/);
  assert.deepEqual(
    found.map((task) => taskJson(task, lines)),
    testCase.expect.tasks,
    label,
  );
  // Spans name the source, not a copy of it.
  for (const item of found.flatMap((task) => [...task.items, ...task.faded])) {
    const text = lines[item.line - 1];
    assert.equal(text.slice(...item.headerSpan), item.header, label);
    assert.equal(text.slice(...item.bodySpan), item.body, label);
  }
}

// One arming case: which targets the write newly arms, and their counts.
function assertArmingCase(helpers, testCase) {
  const label = `${testCase.id} ${testCase.title || ""}`;
  const side = (notes, at) => {
    if (at === null) return null;
    const found = helpers.taskTodosScan(sourceOf(notes[at.path]));
    const record = found.find((task) => task.line === at.line);
    assert.ok(record, `${label}: ${at.path}:${at.line} is a task`);
    return record;
  };
  const tasks = [];
  for (const target of testCase.targets) {
    const was = side(testCase.before, target.before);
    const now = side(testCase.after, target.after);
    if (now && helpers.taskTodoNewlyArms(was ? was.armed : null, now.armed)) {
      tasks.push({ path: target.after.path, line: target.after.line, count: now.count });
    }
  }
  const total = tasks.reduce((sum, task) => sum + task.count, 0);
  assert.deepEqual(
    { ask: total > 0, armed_count: tasks.length, total, tasks },
    testCase.expect,
    label,
  );
}

module.exports = {
  CANONICAL_DIR,
  TASK_TODOS_FIXTURE_FILES,
  isLinkedPluginCheckout,
  fixtureDir,
  readFixture,
  sourceOf,
  assertTodoCase,
  assertArmingCase,
};
