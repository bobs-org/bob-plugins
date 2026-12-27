// api.commandMode.read, and the toast words for `bob templates add`.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { fixtureCatalog, helpers, makeRunner } = require("./command-mode-harness.cjs");

function makeApi(answer, { catalog = fixtureCatalog(), ...overrides } = {}) {
  const spawns = [];
  const childProcess = {
    execFile(file, args, options, done) {
      spawns.push({ file, args, options });
      done(...answer);
    },
  };
  const base = makeRunner({ catalog, ...overrides, deps: { childProcess } });
  base.runner.childProcess = () => childProcess;
  return { ...base, api: helpers.cmCreateApi(base.runner), spawns };
}

test("read returns the output and leaves no trace", async () => {
  const { api, fired, notified, runner, spawns, tmpState } = makeApi([null, '{"ok":true}\n', "note\n"]);
  assert.deepEqual(await api.read(["plan"]), {
    ok: true, code: null, exitCode: 0, stdout: '{"ok":true}\n', stderr: "note\n", reason: null,
  });
  const [{ file, args, options }] = spawns;
  assert.deepEqual([file, args, options.cwd, options.env.NO_COLOR], ["bob", ["plan"], tmpState, "1"]);
  assert.equal(options.timeout, 15000);
  assert.deepEqual([fired, notified], [[], []]);
  assert.deepEqual(runner.runs ? [...runner.runs] : [], []);
});

test("read starts nothing for a command it can't or mustn't run", async () => {
  for (const [argv, code, options] of [
    [["plan"], "loading", { catalog: null }],
    [["templates", "list"], "unknown", {}],
    [["ref", "create", "x"], "refused", {}],
    [["plan"], "refused", { vaultBase: null }],
    [null, "unknown", {}],
  ]) {
    const { api, spawns } = makeApi([null, "", ""], options);
    const result = await api.read(argv);
    assert.deepEqual([result.ok, result.code, spawns.length], [false, code, 0], JSON.stringify(argv));
    assert.ok(result.reason);
  }
});

test("read says how a command failed, and keeps its output", async () => {
  const fail = (fields) => Object.assign(new Error("Command failed"), fields);
  for (const [answer, code, exitCode, reason] of [
    [[fail({ code: 1 }), '{"ok":false}', "error: bad input\n"], "exit", 1, "bad input"],
    [[fail({ code: "ENOENT" }), "", ""], "missing", null, "bob was not found"],
    [[fail({ killed: true, code: null }), "", ""], "timeout", null, "bob took too long to answer"],
  ]) {
    const result = await makeApi(answer).api.read(["plan"], { timeoutMs: 5 });
    assert.deepEqual([result.ok, result.code, result.exitCode, result.reason], [false, code, exitCode, reason]);
    assert.equal(result.stdout, answer[1]);
  }
});

test("an added template's toast is bob's first line", () => {
  const classify = (stdoutText, exitCode = 0) => helpers.cmClassifyRun({
    exitCode, stdoutText, stderrText: exitCode ? "error: no\n" : "", adapterId: "templates-add",
  });
  assert.deepEqual(classify("✓ added 1 task from Weekly review\n  ＋ Draft → gtd_daily\n"), {
    outcome: "completed", summary: "added 1 task from Weekly review",
  });
  assert.equal(classify("", 1).outcome, "failed");
});
