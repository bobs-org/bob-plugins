const assert = require("node:assert/strict");
const test = require("node:test");
const {
  LedgerToolsPlugin,
  helpers,
  makeFreshnessApp,
  withMissingConfig,
} = require("./ledger-tools-harness.cjs");

const report = (overrides = {}) => ({ schema_version: 1, ok: true, command: "cancel", write_images: [], ...overrides });

test("project lifecycle args select preview, cancel, reopen, and settle modes", () => {
  assert.deepEqual(helpers.projectLifecycleArgs("preview", "team/project"), ["projects", "cancel", "-d", "-f", "json", "--", "team/project"]);
  assert.deepEqual(helpers.projectLifecycleArgs("cancel", "--strange", { reason: "because -x" }), ["projects", "cancel", "-o", "-f", "json", "-r", "because -x", "--", "--strange"]);
  assert.deepEqual(helpers.projectLifecycleArgs("reopen", "p", { dryRun: true }), ["projects", "reopen", "-d", "-f", "json", "--", "p"]);
  assert.deepEqual(helpers.projectLifecycleArgs("reopen", "p"), ["projects", "reopen", "-o", "-f", "json", "--", "p"]);
  assert.deepEqual(helpers.projectLifecycleArgs("reopen", "p", { agentTodos: "ab12cd34ef56" }), ["projects", "reopen", "-o", "-A", "ab12cd34ef56", "-f", "json", "--", "p"]);
  assert.deepEqual(helpers.projectLifecycleArgs("sync"), ["projects", "sync", "-o", "-f", "json"]);
  assert.equal(helpers.projectLifecycleArgs("preview", "  "), null);
});

test("project lifecycle decoder preserves bob reports and maps refusals", () => {
  assert.deepEqual(helpers.projectLifecycleDecodeReport(JSON.stringify(report()), ""), { ok: true, report: report() });
  const refused = helpers.projectLifecycleDecodeReport(JSON.stringify(report({ ok: false, refusal: { code: "project_missing", message: "missing", hint: "choose another" } })), "");
  assert.equal(refused.code, "project_missing");
  assert.equal(refused.detail, "choose another");
  assert.equal(refused.agentTodo, null);
  const asked = { digest: "ab12cd34ef56", title: "Reopen #agent task with 1 TODO?" };
  assert.deepEqual(helpers.projectLifecycleDecodeReport(JSON.stringify(report({
    ok: false, refusal: { code: "agent_todo_confirmation_required", message: "confirm" }, agent_todo: asked,
  })), "").agentTodo, asked, "the report a caller shows before it runs bob again");
  assert.equal(helpers.projectLifecycleDecodeReport("not json", "update bob").code, "unsupported");
  assert.equal(helpers.projectLifecycleDecodeReport(JSON.stringify(report({ schema_version: 2 })), "").code, "bad-version");
  assert.equal(helpers.projectLifecycleDecodeHelp("Usage: bob projects cancel", "", 0).ok, true);
  assert.equal(helpers.projectLifecycleDecodeHelp("Usage: bob projects list", "", 0).code, "unsupported");
});

test("a reopen that bob has to ask about reaches the caller with bob's report", async () => {
  const asked = { digest: "ab12cd34ef56", title: "Reopen #agent task with 1 TODO?" };
  const spawned = [];
  const p = Object.assign(Object.create(LedgerToolsPlugin.prototype), {
    projectLifecycleIsDesktop: () => true,
    projectLifecycleSaveOpenMarkdownViews: async () => ({ ok: true }),
    projectLifecycleSpawn: (args, decode = helpers.projectLifecycleDecodeReport) => helpers.bobSpawnJson(args, decode, {
      resolveBobPath: () => ({ path: "/bin/bob", source: "candidate" }),
      execFile: (_path, argv, _options, done) => {
        spawned.push(argv);
        done(Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify(report({
          ok: false, refusal: { code: "agent_todo_confirmation_required", message: "confirm" }, agent_todo: asked,
        })), "");
      },
    }),
  });
  const result = await p.projectLifecycleApi().reopen("Launch.md");
  assert.deepEqual([result.ok, result.code, result.agentTodo], [false, "agent_todo_confirmation_required", asked]);
  assert.equal(spawned.length, 1);
});

function plugin(spawn, app = { workspace: { iterateAllLeaves: (fn) => fn({ view: { getViewType: () => "markdown", save: async () => {} } }) } }) {
  return Object.assign(Object.create(helpers.BobLedgerToolsProjectLifecycleMixin.prototype), {
    projectLifecycleSpawn: spawn,
    projectLifecycleIsDesktop: () => true,
    app,
  });
}

test("projectLifecycle API is frozen, versioned, caches capability, and saves before writes", async () => {
  const calls = [];
  let saved = 0;
  const p = plugin(async (args, _decode, label) => {
    calls.push({ args, label });
    return label.endsWith("--help") ? { ok: true, report: { present: true } } : { ok: true, report: report() };
  }, { workspace: { iterateAllLeaves: (fn) => fn({ view: { getViewType: () => "markdown", save: async () => { saved++; } } }) } });
  const api = p.projectLifecycleApi();
  assert.equal(Object.isFrozen(api), true);
  assert.equal(api.version, 1);
  assert.equal((await api.capability()).ok, true);
  assert.equal((await api.capability()).ok, true);
  assert.equal(calls.length, 1);
  assert.equal((await api.preview("p")).ok, true);
  assert.equal(saved, 0);
  assert.equal((await api.cancel("p", "reason")).ok, true);
  assert.equal((await api.reopen("p")).ok, true);
  assert.equal((await api.settle()).ok, true);
  assert.equal(saved, 3);
  assert.deepEqual(calls.slice(1).map((call) => call.args[1]), ["cancel", "cancel", "reopen", "sync"]);
});

test("project lifecycle refuses mobile calls and prevents writes when editor save fails", async () => {
  const mobile = Object.create(helpers.BobLedgerToolsProjectLifecycleMixin.prototype);
  mobile.projectLifecycleIsDesktop = () => false;
  assert.equal((await mobile.projectLifecycleApi().capability()).code, "desktop_only");
  const p = plugin(async () => { throw new Error("should not spawn"); }, { workspace: { iterateAllLeaves: (fn) => fn({ view: { getViewType: () => "markdown", save: async () => { throw new Error("no"); } } }) } });
  assert.equal((await p.projectLifecycleApi().cancel("p")).code, "save-failed");
});

function makePlugin() {
  const app = makeFreshnessApp({ tasks: [] });
  app.vault = {
    ...app.vault,
    getMarkdownFiles: () => [],
    on: () => ({}),
  };
  app.metadataCache = {
    ...app.metadataCache,
    on: () => ({}),
  };
  app.loadLocalStorage = () => null;
  app.saveLocalStorage = () => {};
  return withMissingConfig(() => {
    const instance = new LedgerToolsPlugin(app, {});
    instance.onload();
    return instance;
  });
}

test("onload installs projectLifecycle and registers bob-plan", () => {
  const instance = makePlugin();
  assert.equal(typeof LedgerToolsPlugin.prototype.projectLifecycleApi, "function");
  assert.equal(instance.api.projectLifecycle.version, 1);
  assert.equal(Object.isFrozen(instance.api.projectLifecycle), true);
  assert.equal(typeof instance.codeBlocks["bob-plan"], "function");
});
