"use strict";
// `api.recipes`: recipe text that is in no note, painted and checked for
// another plugin (docs/develop/plugin-apis.md, "Bob SASE").
const assert = require("node:assert/strict");
const { getEventListeners } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const { SaseDocuments, saseRuntime } = require("../plugins/bob-sase/main.js").helpers;
const { loadPlugin, open, until, FakeElement, note } = require("./bob-sase-harness.cjs");

const UNAVAILABLE = { state: "unavailable", issues: [] };
const unknown = (name, from) => ({
  from, to: from + name.length + 1, code: "unknown_macro", severity: "warning", message: "Unknown macro `" + name + "`",
});
const range = (startLine, start, endLine, end) => ({
  start: { line: startLine, character: start }, end: { line: endLine, character: end },
});

// A ready server like the installed one, and the drafts it has seen.
async function draft(t, config = {}) {
  const env = await open(t, "#plan", { terse: true, ...config });
  await env.settle();
  const seen = async method => (await env.log(method)).map(message => message.params.textDocument)
    .filter(({ uri }) => uri.includes("draft"));
  return Object.assign(env, {
    recipes: env.instance.api.recipes, seen,
    // Nothing is left behind: no listener, no open document, no note entry.
    async clean(count) {
      await env.settle();
      const opened = (await seen("didOpen")).map(({ uri }) => uri);
      const closed = (await seen("didClose")).map(({ uri }) => uri);
      assert.equal(opened.length, count);
      assert.equal(new Set(opened).size, count, "every draft has its own URI");
      assert.deepEqual(closed.toSorted(), opened.toSorted());
      assert.equal(env.client.drafts.size, 0);
      assert.deepEqual([...env.docs.notes.keys()], [note]);
      assert.equal(env.client.documents.size, 1);
    },
  });
}

test("the namespace is additive and frozen", async t => {
  const { instance } = await loadPlugin(t, { enabled: false });
  assert.equal(instance.api.version, 1);
  assert.equal(instance.api.recipes.version, 1);
  assert.ok(Object.isFrozen(instance.api) && Object.isFrozen(instance.api.recipes));
});

test("a versionless reply answers, clean or not, in the asked project", async t => {
  const env = await draft(t, { projects: ["é &p"] });
  assert.deepEqual(await env.recipes.check("#plan"), { state: "ok", issues: [] });
  assert.deepEqual(await env.recipes.check("🙂 #nope_x go", { project: " é &p " }), {
    state: "ok", issues: [unknown("nope_x", 3)],
  });
  assert.deepEqual(await env.recipes.check(""), { state: "ok", issues: [] });
  const opened = await env.seen("didOpen");
  assert.deepEqual(opened.map(({ text }) => text), ["#plan", "🙂 #nope_x go", ""]);
  assert.deepEqual(opened.map(({ uri }) => /\?(.*)$/.exec(uri)[1]), [
    "bob_block=1", "project=%C3%A9%20%26p&bob_block=1", "bob_block=1",
  ]);
  await env.clean(3);
});

test("a version that is present has to match, and only this draft's URI answers", async t => {
  const env = await draft(t, { terse: false, holdIssues: true });
  let settled = false;
  const check = env.recipes.check("#nope").finally(() => { settled = true; });
  const [uri] = env.client.drafts.keys();
  const [other] = env.client.documents.keys();
  env.client.publish({ uri, version: 2, diagnostics: [] });
  env.client.publish({ uri, diagnostics: null });
  env.client.publish({ uri: other, diagnostics: [] });
  env.client.publish({ uri: uri + "0", diagnostics: [] });
  await env.settle();
  assert.equal(settled, false);
  await env.release({ holdIssues: false });
  assert.deepEqual(await check, { state: "ok", issues: [unknown("nope", 0)] });
  // Late and repeated replies find no listener.
  env.client.publish({ uri, version: 1, diagnostics: [] });
  await env.clean(1);
});

test("an unknown project falls back to none, once per connection", async t => {
  const env = await draft(t, { projects: ["demo"] });
  const issues = [unknown("nope", 0)];
  assert.deepEqual(await env.recipes.check("#nope", { project: "absent" }), { state: "ok", issues });
  assert.deepEqual(await env.recipes.check("#nope", { project: "absent" }), { state: "ok", issues });
  assert.deepEqual(await env.recipes.check("#nope", { project: "gh_private__key" }), { state: "ok", issues });
  const asked = (await env.seen("didOpen")).map(({ uri }) => /project=([^&]*)/.exec(uri)?.[1] ?? null);
  assert.deepEqual(asked, ["absent", null, null, null]);
  await env.clean(4);
});

test("issues keep their whole range, across lines and past the end", async t => {
  const text = "#plan\r\na #x(b=1,\r\n  c=2) 🙂";
  const env = await draft(t, {
    issues: [
      { severity: 1, code: "bad_args", message: "Bad", range: range(1, 2, 2, 6) },
      { severity: 2, message: "Past the end", range: range(2, 7, 9, 0) },
      { severity: 2, code: 7, message: "Past the line", range: range(0, 4, 0, 99) },
      { severity: 1, code: "no_range" },
      { severity: 3, code: "hint", message: "Never shown", range: range(0, 0, 0, 1) },
    ],
  });
  const { state, issues } = await env.recipes.check(text);
  assert.equal(state, "ok");
  assert.deepEqual(issues, [
    { from: 9, to: 24, code: "bad_args", severity: "error", message: "Bad" },
    { from: 25, to: 27, code: null, severity: "warning", message: "Past the end" },
    { from: 4, to: 5, code: 7, severity: "warning", message: "Past the line" },
    { from: 0, to: 0, code: "no_range", severity: "error", message: "" },
  ]);
  assert.equal(text.slice(9, 24), "#x(b=1,\r\n  c=2)");
  assert.equal(text.slice(25, 27), "🙂");
  await env.clean(1);
});

test("overlapping checks each get their own answer", async t => {
  const env = await draft(t, { holdIssues: true });
  const names = ["nope_a", "plan", "nope_b", "plan"];
  const checks = names.map(name => env.recipes.check("#" + name));
  assert.equal(env.client.drafts.size, 4);
  await env.release({ holdIssues: false });
  assert.deepEqual(await Promise.all(checks), names.map(name => ({
    state: "ok", issues: name === "plan" ? [] : [unknown(name, 0)],
  })));
  await env.clean(4);
});

test("an abort ends the check at once and leaves the others alone", async t => {
  const env = await draft(t, { holdIssues: true });
  const controller = new AbortController();
  const { signal } = controller;
  const stopped = env.recipes.check("#nope_a", { signal });
  const kept = env.recipes.check("#nope_b", { signal: new AbortController().signal });
  assert.equal(getEventListeners(signal, "abort").length, 1);
  controller.abort();
  assert.deepEqual(await stopped, UNAVAILABLE);
  assert.equal(getEventListeners(signal, "abort").length, 0);
  await env.release({ holdIssues: false });
  assert.deepEqual((await kept).issues, [unknown("nope_b", 0)]);
  // Already aborted: nothing is sent.
  assert.deepEqual(await env.recipes.check("#plan", { signal }), UNAVAILABLE);
  await env.clean(2);

  const live = new AbortController();
  await env.recipes.check("#plan", { signal: live.signal });
  assert.equal(getEventListeners(live.signal, "abort").length, 0);
});

test("two seconds of silence is unavailable, and a late reply changes nothing", async t => {
  const env = await draft(t, { holdIssues: true });
  assert.equal(env.client.draftMs, 2000);
  env.client.draftMs = 25;
  assert.deepEqual(await env.recipes.check("#nope"), UNAVAILABLE);
  await env.release({ holdIssues: false });
  await env.clean(1);
  assert.deepEqual((await env.recipes.check("#nope")).issues, [unknown("nope", 0)]);
});

test("a lost server ends every check, and its successor never sees the drafts", async t => {
  const env = await draft(t, { holdIssues: true });
  const checks = [env.recipes.check("#nope"), env.recipes.check("#plan", { project: "demo" })];
  env.client.request("test/crash", {}).catch(() => {});
  assert.deepEqual(await Promise.all(checks), [UNAVAILABLE, UNAVAILABLE]);
  assert.equal(env.client.drafts.size, 0);
  assert.equal(env.client.ready, false);
  assert.deepEqual(await env.recipes.check("#plan"), UNAVAILABLE);
  await until(() => env.client.ready);
  await env.clean(0);
});

test("turning the server off ends a check in flight", async t => {
  const env = await draft(t, { holdIssues: true });
  const check = env.recipes.check("#nope");
  await env.instance.configure({ enabled: false });
  assert.deepEqual(await check, UNAVAILABLE);
  assert.equal(env.client.drafts.size, 0);
  assert.deepEqual(await env.recipes.check("#plan"), UNAVAILABLE);
});

test("a check never starts a server", async t => {
  const cold = await open(t, "#plan", {}, { ready: false });
  assert.deepEqual(await cold.instance.api.recipes.check("#plan"), UNAVAILABLE);
  cold.instance.documents = cold.docs;
  assert.deepEqual(await cold.instance.api.recipes.check("#plan"), UNAVAILABLE);
  assert.equal(cold.launches, 0);
  const starting = await open(t, "#plan", { holdInit: true }, { ready: false });
  starting.connect();
  assert.deepEqual(await starting.instance.api.recipes.check("#plan"), UNAVAILABLE);
  assert.equal(starting.launches, 1);
  for (const options of [{ mobile: true }, { missing: true }, { enabled: false }]) {
    const { instance } = await loadPlugin(t, options);
    assert.deepEqual(await instance.api.recipes.check("#plan"), UNAVAILABLE);
    assert.ok(!instance.documents);
  }
});

// Each row as [class, text] runs, with the innermost class for nested spans.
const runs = el => el.children.map(row => {
  const walk = (node, cls) => node.children.length ? node.children.flatMap(child => walk(child, child.className || cls))
    : [[cls, node.textContent]];
  return walk(row, "").filter(([, text]) => text);
});
const plain = text => ["", text];
const token = (style, text) => ["bob-sase-token bob-sase-" + style, text];
const issue = (severity, text) => ["bob-sase-diagnostic bob-sase-" + severity, text];

test("paint uses the card's rows and token classes with no server, on mobile too", async t => {
  for (const options of [{ enabled: false }, { mobile: true }, { missing: true }]) {
    const { instance, loads } = await loadPlugin(t, options);
    const before = loads.length;
    const el = new FakeElement();
    el.className = "host";
    instance.api.recipes.paint(el, "%m:opus #beau #plan\nShip {{ x }} <b>&</b>");
    assert.equal(el.className, "host bob-sase-recipe");
    assert.deepEqual(el.children.map(row => row.className), ["bob-sase-row", "bob-sase-row"]);
    assert.deepEqual(runs(el), [
      [token("directive", "%m"), plain(":opus "), token("macro", "#beau"), plain(" "), token("macro", "#plan")],
      [plain("Ship "), token("delimiter", "{{"), plain(" "), token("variable", "x"), plain(" "),
        token("delimiter", "}}"), plain(" <b>&</b>")],
    ]);
    // A repaint replaces everything, and empty text keeps one row of height.
    instance.api.recipes.paint(el, "");
    assert.equal(el.className, "host bob-sase-recipe");
    assert.equal(el.children.length, 1);
    assert.equal(el.textContent, "");
    assert.equal(loads.length, before);
  }
});

test("paint marks issues inside tokens, across lines, and never past the text", async t => {
  const { instance } = await loadPlugin(t, { enabled: false });
  const paint = (text, issues) => {
    const el = new FakeElement();
    instance.api.recipes.paint(el, text, issues);
    assert.equal(el.children.map(row => row.textContent).join("\n"), text.replaceAll("\r\n", "\n"));
    return runs(el);
  };
  const at = (from, to, severity = "warning") => ({ from, to, severity });
  assert.deepEqual(paint("go #nope now", [at(3, 8)]), [[plain("go "), issue("warning", "#nope"), plain(" now")]]);
  assert.deepEqual(paint("#x(a,\r\n  b) c", [at(0, 11, "error")]), [
    [issue("error", "#x"), issue("error", "(a,")], [issue("error", "  b)"), plain(" c")],
  ]);
  // An error keeps its color inside a warning, whichever comes first.
  for (const issues of [[at(0, 6), at(2, 4, "error")], [at(2, 4, "error"), at(0, 6)]]) {
    assert.deepEqual(paint("abcdef", issues), [[issue("warning", "ab"), issue("error", "cd"), issue("warning", "ef")]]);
  }
  // A point widens to one character. Ranges from an older text are dropped.
  assert.deepEqual(paint("a🙂", [at(3, 3, "error")]), [[plain("a"), issue("error", "🙂")]]);
  assert.deepEqual(paint("abc", [at(1, 9), at(-1, 2), at(2, 1), at(0, 3, "hint"), at(NaN, 1)]), [[plain("abc")]]);
  assert.deepEqual(paint("abc", null), [[plain("abc")]]);
});

test("what check reports, paint can mark", async t => {
  const env = await draft(t);
  const text = "%m:opus #nope #plan";
  const { issues } = await env.recipes.check(text);
  const el = new FakeElement();
  env.recipes.paint(el, text, issues);
  assert.deepEqual(runs(el), [[
    token("directive", "%m"), plain(":opus "), issue("warning", "#nope"), plain(" "), token("macro", "#plan"),
  ]]);
});

test("the painted recipe takes the note's token and underline styles", () => {
  const css = fs.readFileSync(path.join(__dirname, "../plugins/bob-sase/styles.css"), "utf8");
  assert.match(css, /:is\(\.bob-sase-card, \.bob-sase-recipe\) \.bob-sase-token \{/);
  assert.match(css, /:is\(\.cm-content, \.bob-sase-recipe\) \.bob-sase-diagnostic \{/);
});

const real = path.join(os.homedir(), ".local/bin/sase");
test("real sase lsp answers a cold draft, an unknown macro and an unknown project", {
  skip: !fs.existsSync(real) && "sase is not installed",
}, async t => {
  const { instance } = await loadPlugin(t, { enabled: false });
  const docs = new SaseDocuments(saseRuntime({ enabled: true, sasePath: real }, __dirname));
  t.after(() => docs.shutdown());
  docs.client.start(true);
  await until(() => docs.client.ready, "server ready", 20000);
  instance.documents = docs;
  const { check } = instance.api.recipes;
  const cold = await check("#plan\nthen #bob_sase_nope(a=1,\n b=2) it");
  assert.equal(cold.state, "ok");
  const [found] = cold.issues;
  assert.equal(cold.issues.length, 1);
  assert.deepEqual([found.code, found.severity, found.from, found.to], ["unknown_macro", "warning", 11, 36]);
  const answers = await Promise.all(["#plan", "#bob_sase_nope", ""].map(text => check(text, { project: "bob-sase-no-such-project" })));
  assert.deepEqual(answers.map(({ state, issues }) => [state, issues.map(({ code }) => code)]), [
    ["ok", []], ["ok", ["unknown_macro"]], ["ok", []],
  ]);
  // Why the Agent composer drops `::` when it switches to one of these.
  const codes = async text => (await check(text)).issues.map(({ code }) => code);
  assert.deepEqual(await Promise.all(["#plan:: Mulch", "#if_so_plan:: Mulch", "#plan Mulch"].map(codes)),
    [["too_many_args"], ["too_many_args"], []]);
  // #research_swarm comes from a plugin that may not be installed.
  if ((await codes("#research_swarm")).includes("unknown_macro")) t.diagnostic("#research_swarm is not installed");
  else assert.deepEqual(await codes("#research_swarm(plan=true):: Mulch"), []);
  // The empty list the server sends after each close reaches nobody.
  await delay(100);
  assert.deepEqual([docs.client.drafts.size, docs.client.documents.size, docs.notes.size], [0, 0, 0]);
});
