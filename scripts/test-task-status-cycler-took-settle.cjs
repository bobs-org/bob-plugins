const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { helpers, TaskStatusCyclerPlugin } = require("./task-status-cycler-harness.cjs");

const vectorFile = path.join(__dirname, "../plugins/task-status-cycler/scripts/fixtures/took/eligibility.json");
const vectors = JSON.parse(fs.readFileSync(vectorFile, "utf8"));
const vector = vectors.cases.find((entry) => !entry.expected.reason);

function doneLine(line, day) {
  return helpers.rewriteTaskLineAsDone(line, day);
}

function closeTask(text, identity, day) {
  const lines = text.split(/\r?\n/);
  const index = lines.findIndex((line) => helpers.lineContainsStandaloneBlockId(line, identity.block_id));
  assert.notEqual(index, -1);
  lines[index] = doneLine(lines[index], day);
  return lines.join("\n");
}

function report(answer = "1", window = "1450-1455", extra = {}) {
  return {
    ok: true,
    task_complete: { note_path: vector.identity.path, block_id: vector.identity.block_id, action: "already_done" },
    took: {
      answer,
      outcome: answer === "0" ? "skipped" : "recorded",
      disposition: answer === "0" ? "consumed" : "moved",
      row: answer === "0" ? null : { name: "READ", window },
    },
    ...extra,
  };
}

function setup(options = {}) {
  const disk = { ...vector.notes };
  disk[vector.task_path] = closeTask(disk[vector.task_path], vector.identity, vector.today);
  const files = new Map(Object.keys(disk).map((filePath) => [filePath, { path: filePath }]));
  const views = options.views || [];
  const app = {
    isMobile: false,
    vault: {
      adapter: { basePath: "/vault" },
      getAbstractFileByPath: (filePath) => files.get(filePath) || null,
      read: async (file) => disk[file.path] ?? null,
      cachedRead: async (file) => disk[file.path] ?? null,
      modify: async (file, text) => { disk[file.path] = text; },
      process: async (file, update) => {
        const current = disk[file.path];
        const next = update(current);
        if (next !== current) disk[file.path] = next;
      },
    },
    workspace: {
      getLeavesOfType: () => views,
      getActiveFile: () => null,
    },
    plugins: { plugins: {} },
  };
  const took = {
    version: 1,
    snapshot: () => ({ path: vector.day_path, day: vector.today, text: disk[vector.day_path] }),
    open: async () => null,
  };
  app.plugins.plugins["bob-ledger-tools"] = { api: { took } };
  const plugin = Object.create(TaskStatusCyclerPlugin.prototype);
  plugin.app = app;
  const calls = [];
  const execFile = options.execFile || ((_exe, args, _opts, callback) => {
    const answer = args[args.indexOf("-T") + 1];
    disk[vector.day_path] += "- (14:50–14:55) DEV · READ Work item\n";
    callback(null, JSON.stringify(report(answer, "1450-1455", options.extraReport || {})), "");
  });
  const injected = {
    views,
    resolveBobExecutable: options.resolveBobExecutable || (() => ({ path: "/bin/bob", identity: "bob-inode-1" })),
    bobExecFile: (exe, args, execOptions, callback) => {
      calls.push({ exe, args, execOptions });
      execFile(exe, args, execOptions, callback, disk, views);
    },
  };
  const request = {
    status: "accepted",
    answer: "1",
    window: "14:50-14:55",
    optionWindow: "1450-1455",
    manual: "x=1",
    identity: vector.identity,
    taskPath: vector.task_path,
    dayPath: vector.day_path,
    day: vector.today,
    snapshot: { path: vector.day_path, day: vector.today, text: disk[vector.day_path] },
    resolver: helpers.createTookNotesResolver(vector.notes, { catalog: vector.catalog || [], plan: vector.plan || {} }),
    settings: vector.settings || {},
    vaultPath: "/vault",
    executable: { path: "/bin/bob", identity: "bob-inode-1" },
    ...options.request,
  };
  return { app, disk, plugin, injected, request, calls, took, views };
}

test("settlement saves Done state, commits one ledger-only capture with the pinned window, and returns Bob's Gap Note offer", async () => {
  const fixture = setup({ extraReport: { gap_note: { offer: { threshold_minutes: 10 } } } });
  const beforeTask = fixture.disk[vector.task_path];
  const beforeDay = fixture.disk[vector.day_path];
  const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(result.status, "recorded", JSON.stringify(result));
  assert.equal(result.gap_note.offer.threshold_minutes, 10);
  assert.notEqual(fixture.disk[vector.day_path], beforeDay);
  assert.equal(fixture.disk[vector.task_path], beforeTask, "Bob must not run a second close write");
  assert.deepEqual(fixture.calls[0].args, ["capture", "-T", "1", "--expect-past-windows", "1450-1455", "-f", "json", "--", "!tasks:target"]);
  assert.equal(fixture.calls[0].exe, "/bin/bob");
  assert.equal(fixture.calls[0].execOptions.env.BOB_DIR, "/vault");
  assert.equal(fixture.calls[0].execOptions.env.NO_COLOR, "1");
  assert.equal(fixture.calls[0].execOptions.timeout, 12000);
  assert.equal(fixture.plugin._tookCaptureReceipts.size, 1);
  const duplicate = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(duplicate.error.code, "duplicate-receipt");
  assert.equal(fixture.calls.length, 1);
});

test("a proven daily-note changed-on-disk abort retries once with the same window guard", async () => {
  let commits = 0;
  const fixture = setup({ execFile: (_exe, args, _opts, callback, disk) => {
    commits += 1;
    if (commits === 1) {
      disk[vector.day_path] += "<!-- external edit -->\n";
      const body = { ok: false, error: { code: "capture_io", message: `refusing to overwrite ${vector.day_path}: note changed on disk after planning` } };
      callback(Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify(body), "");
      return;
    }
    disk[vector.day_path] += "- (14:50–14:55) DEV · READ Work item\n";
    callback(null, JSON.stringify(report("1")), "");
  } });
  const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(result.status, "recorded");
  assert.equal(commits, 2);
  assert.deepEqual(fixture.calls.map((call) => call.args.filter((arg) => arg === "--expect-past-windows" || arg === "1450-1455")), [
    ["--expect-past-windows", "1450-1455"],
    ["--expect-past-windows", "1450-1455"],
  ]);
  assert.match(fixture.disk[vector.day_path], /external edit/);
});

test("a Bob-validated raw answer reuses its returned window when it has no offered option window", async () => {
  const fixture = setup({ request: { answer: "14:53", optionWindow: null, window: "14:50-14:55" } });
  const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(result.status, "recorded");
  assert.deepEqual(fixture.calls[0].args, ["capture", "-T", "14:53", "--expect-past-windows", "1450-1455", "-f", "json", "--", "!tasks:target"]);
});

test("stale-window refusals and malformed replies do not retry or invent a manual draft", async () => {
  for (const failure of [
    { body: { ok: false, error: { code: "pomodoro_past_windows_changed", message: "timeline changed" } }, stderr: "" },
    { body: null, stderr: "not json" },
  ]) {
    let count = 0;
    const fixture = setup({ execFile: (_exe, _args, _opts, callback) => {
      count += 1;
      callback(Object.assign(new Error("exit 1"), { code: 1 }), failure.body ? JSON.stringify(failure.body) : "bad json", failure.stderr);
    } });
    const result = await fixture.plugin.settleTookCaptureAfterClose({ ...fixture.request, manual: null }, fixture.injected);
    assert.equal(result.status, "failed");
    assert.equal(count, 1);
    assert.equal("manual" in result, false);
    assert.match(fixture.disk[vector.task_path], /\[x\] #task Work item/);
  }
});

test("only a proven daily conflict retries, and an exhausted retry keeps the task closed", async () => {
  let commits = 0;
  const fixture = setup({ execFile: (_exe, _args, _opts, callback) => {
    commits += 1;
    const body = { ok: false, error: { code: "capture_io", message: `refusing to overwrite ${vector.day_path}: note changed on disk after planning` } };
    callback(Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify(body), "");
  } });
  const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(result.status, "failed");
  assert.equal(commits, 2);
  assert.equal(fixture.plugin._tookCaptureReceipts.size, 0);
  assert.match(fixture.disk[vector.task_path], /\[x\] #task Work item/);
});

test("a replaced pinned bob binary is refused before commit", async () => {
  const fixture = setup({ resolveBobExecutable: () => ({ path: "/opt/bob", identity: "replacement" }) });
  const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(result.error.code, "bob-replaced");
  assert.equal(fixture.calls.length, 0);
});

test("settlement rechecks the configured executable even when it is absent from PATH", async () => {
  const fixture = setup();
  delete fixture.injected.resolveBobExecutable;
  fixture.injected.env = { PATH: "" };
  fixture.app.plugins.plugins["bob-ledger-tools"].api.stats = {
    bobPath: () => ({ source: "config", path: process.execPath }),
  };
  fixture.request.executable = helpers.cyclerTookCaptureExecutableInfo(fixture.injected, fixture.app);
  const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(result.status, "recorded");
  assert.equal(fixture.calls[0].exe, fs.realpathSync(process.execPath));
});

test("zero consumes the link without a window guard and a same-day reopen restores the exact ledger preimage", async () => {
  const fixture = setup({ request: { answer: "0", window: null, optionWindow: null, manual: null } });
  const before = fixture.disk[vector.day_path];
  const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(result.status, "consumed");
  assert.deepEqual(fixture.calls[0].args, ["capture", "-T", "0", "-f", "json", "--", "!tasks:target"]);
  const restored = await fixture.plugin.takeBackTookCaptureOnReopen({ identity: vector.identity, vaultPath: "/vault" }, fixture.injected);
  assert.equal(restored.status, "restored");
  assert.equal(fixture.disk[vector.day_path], before);
  assert.equal(fixture.plugin._tookCaptureReceipts.size, 0);
});

test("edited ledger and next-day reopen keep the record and consume the one-shot receipt", async () => {
  const fixture = setup();
  await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  fixture.disk[vector.day_path] += "User edit\n";
  const kept = await fixture.plugin.takeBackTookCaptureOnReopen({ identity: vector.identity, vaultPath: "/vault" }, fixture.injected);
  assert.equal(kept.status, "kept-recorded");
  assert.match(kept.message, /stays recorded \(edited since\)/);
  assert.equal((await fixture.plugin.takeBackTookCaptureOnReopen({ identity: vector.identity, vaultPath: "/vault" }, fixture.injected)).status, "none");

  const next = setup();
  await next.plugin.settleTookCaptureAfterClose(next.request, next.injected);
  next.took.snapshot = () => ({ path: "2026/20261217.md", day: "2026-12-17", text: "" });
  assert.equal((await next.plugin.takeBackTookCaptureOnReopen({ identity: vector.identity, vaultPath: "/vault" }, next.injected)).status, "none");
  assert.equal(next.plugin._tookCaptureReceipts.size, 0);
});

test("an untouched recorded close restores the exact saved ledger bytes", async () => {
  const fixture = setup();
  const before = fixture.disk[vector.day_path];
  assert.equal((await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected)).status, "recorded");
  const restored = await fixture.plugin.takeBackTookCaptureOnReopen({ identity: vector.identity, vaultPath: "/vault" }, fixture.injected);
  assert.equal(restored.status, "restored");
  assert.equal(fixture.disk[vector.day_path], before);
});

test("an unnamed record refreshes open views and reopens only while untouched", async () => {
  const before = "## Pomodoros\n- [ ] ()\n  - [[tasks#^target]]\n";
  const after = "## Pomodoros\n- [x] (**1450-1455** [t:: 5m])\n  - 🍅 ~~[[tasks#^target]]~~\n";
  for (const edited of [false, true]) {
    const texts = [before, before];
    const views = texts.map((_, i) => ({
      file: { path: vector.day_path },
      editor: { getValue: () => texts[i], setValue: (value) => { texts[i] = value; } },
    }));
    const fixture = setup({ views, execFile: (_exe, _args, _opts, callback, disk) => {
      disk[vector.day_path] = after;
      const body = report();
      body.took.row.name = "";
      callback(null, JSON.stringify(body), "");
    } });
    fixture.disk[vector.day_path] = before;
    const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
    assert.equal(result.status, "recorded");
    assert.deepEqual(texts, [after, after]);
    if (edited) {
      fixture.disk[vector.day_path] += "User edit\n";
      texts.fill(fixture.disk[vector.day_path]);
    }
    const reopen = await fixture.plugin.takeBackTookCaptureOnReopen({
      identity: vector.identity, vaultPath: "/vault",
    }, fixture.injected);
    assert.equal(reopen.status, edited ? "kept-recorded" : "restored");
    if (edited) assert.equal(reopen.message, "Pomodoro 14:50–14:55 stays recorded (edited since).");
    const expected = edited ? after + "User edit\n" : before;
    assert.equal(fixture.disk[vector.day_path], expected);
    assert.deepEqual(texts, [expected, expected]);
    assert.equal(fixture.plugin._tookCaptureReceipts.size, 0);
  }
});

test("a final concurrent daily edit defeats the atomic receipt restore", async () => {
  const fixture = setup();
  await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  const committed = fixture.disk[vector.day_path];
  fixture.app.vault.process = async (file, update) => {
    fixture.disk[file.path] += "Concurrent edit at guarded write\n";
    const current = fixture.disk[file.path];
    const next = update(current);
    if (next !== current) fixture.disk[file.path] = next;
  };
  const result = await fixture.plugin.takeBackTookCaptureOnReopen({ identity: vector.identity, vaultPath: "/vault" }, fixture.injected);
  assert.equal(result.status, "kept-recorded");
  assert.match(fixture.disk[vector.day_path], /Concurrent edit at guarded write/);
  assert.match(fixture.disk[vector.day_path], /14:50–14:55/);
  assert.notEqual(fixture.disk[vector.day_path], committed);
});

test("same-note reopen preserves the reopened task line while removing only the recorded ledger change", async () => {
  const fixture = setup();
  const day = vector.day_path;
  const id = { path: day, block_id: "same" };
  const original = `## Pomodoros\n- [ ] () — DEV\n  - [[20261216#^same]]\n- [ ] #task Work item ^same\n`;
  const done = closeTask(original, id, vector.today);
  fixture.disk[day] = done;
  fixture.request.identity = id;
  fixture.request.taskPath = day;
  fixture.request.dayPath = day;
  fixture.request.resolver = { resolve: () => day, type: () => ({ key: "DEV", display: "DEV" }), clock: () => ({ offClock: false }) };
  fixture.injected.bobExecFile = (_exe, _args, _opts, callback) => {
    fixture.disk[day] += "- (14:50–14:55) DEV · READ Work item\n";
    const body = { ...report("1"), task_complete: { note_path: day, block_id: "same", action: "already_done" } };
    callback(null, JSON.stringify(body), "");
  };
  const closed = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(closed.status, "recorded");
  const current = fixture.disk[day].replace(/- \[x\] #task Work item(?:\s+\[completion:: [^\]]+\])? \^same/, "- [ ] #task Work item ^same");
  assert.notEqual(current, fixture.disk[day]);
  let liveText = current;
  fixture.injected.views.push({
    file: { path: day },
    editor: { getValue: () => liveText, setValue: (value) => { liveText = value; } },
  });
  const reopened = await fixture.plugin.takeBackTookCaptureOnReopen({ identity: id, vaultPath: "/vault" }, fixture.injected);
  assert.equal(reopened.status, "restored");
  assert.match(fixture.disk[day], /- \[ \] #task Work item \^same/);
  assert.equal(liveText, fixture.disk[day]);
  assert.doesNotMatch(fixture.disk[day], /14:50–14:55/);
  assert.match(fixture.disk[day], /\[\[20261216#\^same\]\]/);
});

test("dirty task buffers are saved before commit and a live edit during bob survives refresh", async () => {
  const base = setup();
  const diskTask = base.disk[vector.task_path];
  const dirtyText = diskTask.replace("Work item", "User's closed work item");
  let editorText = dirtyText;
  let saves = 0;
  const taskView = {
    file: { path: vector.task_path },
    editor: { getValue: () => editorText, setValue: (value) => { editorText = value; } },
    save: async () => { saves += 1; base.disk[vector.task_path] = editorText; },
  };
  base.app.workspace.getLeavesOfType = () => [{ view: taskView }];
  const settled = await base.plugin.settleTookCaptureAfterClose(base.request, base.injected);
  assert.equal(settled.status, "recorded");
  assert.equal(saves, 1);
  assert.equal(base.disk[vector.task_path], dirtyText);

  let liveText = base.disk[vector.day_path];
  const dayView = {
    file: { path: vector.day_path },
    editor: { getValue: () => liveText, setValue: (value) => { liveText = value; } },
    save: async () => {},
  };
  const raced = setup({ views: [dayView], execFile: (_exe, _args, _opts, callback, disk) => {
    disk[vector.day_path] += "- (14:50–14:55) DEV · READ Work item\n";
    liveText = "User typed while bob ran";
    callback(null, JSON.stringify(report("1")), "");
  } });
  liveText = raced.disk[vector.day_path];
  const result = await raced.plugin.settleTookCaptureAfterClose(raced.request, raced.injected);
  assert.equal(result.status, "recorded");
  assert.equal(liveText, "User typed while bob ran");
});

test("a failed ledger commit never reverses a concurrent reopen", async () => {
  const fixture = setup({ execFile: (_exe, _args, _opts, callback, disk) => {
    const task = disk[vector.task_path];
    disk[vector.task_path] = task.replace("[x]", "[ ]").replace(/\s+\[completion:: [^\]]+\]/, "");
    callback(Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify({ ok: false, error: { code: "took_not_applicable", message: "task state changed" } }), "");
  } });
  fixture.disk[vector.task_path] += "- [ ] #task Sibling ^sibling\n";
  const beforeDay = fixture.disk[vector.day_path];
  fixture.request.bulletText = beforeDay.split("\n")[vector.expected.bullet_range[0]];
  const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
  assert.equal(result.status, "failed");
  assert.equal(result.manual, "x=1");
  assert.equal(fixture.disk[vector.day_path], beforeDay);
  assert.match(fixture.disk[vector.task_path], /\[ \] #task Work item/);
  assert.match(fixture.disk[vector.task_path], /\[ \] #task Sibling \^sibling/);
});

const ZERO = { answer: "0", window: null, optionWindow: null, manual: null, zeroGuard: "abc123" };

function joinedReport(joined = { name: "PLAN", window: "1025-1050" }) {
  const body = report("0");
  body.took.disposition = "joined";
  body.took.joined = joined;
  return body;
}

function joinSetup(joined) {
  return setup({ request: ZERO, execFile: (_exe, _args, _opts, callback, disk) => {
    disk[vector.day_path] += "joined\n";
    callback(null, JSON.stringify(joinedReport(joined)), "");
  } });
}

test("zero can join the running Pomodoro and a same-day reopen moves the link back", async () => {
  const identity = { identity: vector.identity, vaultPath: "/vault" };
  for (const [joined, name] of [[undefined, "PLAN"], [{ window: "1025-1050" }, "10:25–10:50"]]) {
    for (const edited of [false, true]) {
      const fixture = joinSetup(joined);
      const before = fixture.disk[vector.day_path];
      const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
      assert.equal(result.status, "joined");
      assert.equal(result.window, null);
      assert.equal(result.joined.window, "1025-1050");
      assert.deepEqual(fixture.calls[0].args,
        ["capture", "-T", "0", "--expect-took-zero", "abc123", "-f", "json", "--", "!tasks:target"]);
      const [receipt] = fixture.plugin._tookCaptureReceipts.values();
      assert.equal(receipt.disposition, "joined");
      assert.equal(receipt.destination.window, "1025-1050");
      if (edited) fixture.disk[vector.day_path] += "User edit\n";
      const reopen = await fixture.plugin.takeBackTookCaptureOnReopen(identity, fixture.injected);
      assert.equal(reopen.status, edited ? "kept-recorded" : "restored");
      assert.equal(reopen.message, edited
        ? `The task link stays in ${name} (edited since).`
        : `The task link moved back out of ${name}.`);
      if (!edited) assert.equal(fixture.disk[vector.day_path], before);
    }
  }
});

test("a joined receipt without its Pomodoro is refused", async () => {
  const fixture = joinSetup({ name: "PLAN" });
  assert.equal((await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected)).status, "failed");
});

test("a retried zero keeps the guard the user answered, and a changed destination never retries", async () => {
  const daily = { code: "capture_io", message: `refusing to overwrite ${vector.day_path}: note changed on disk after planning` };
  for (const [error, status, commits] of [
    [daily, "joined", 2],
    [{ code: "took_zero_changed", message: daily.message }, "failed", 1],
  ]) {
    const fixture = setup({ request: ZERO, execFile: (_exe, _args, _opts, callback, disk) => {
      if (fixture.calls.length === 1) {
        callback(Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify({ ok: false, error }), "");
        return;
      }
      disk[vector.day_path] += "joined\n";
      callback(null, JSON.stringify(joinedReport()), "");
    } });
    const result = await fixture.plugin.settleTookCaptureAfterClose(fixture.request, fixture.injected);
    assert.equal(result.status, status);
    assert.equal(fixture.calls.length, commits);
    for (const { args } of fixture.calls) assert.equal(args[args.indexOf("--expect-took-zero") + 1], "abc123");
  }
});
