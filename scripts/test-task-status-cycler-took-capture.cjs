const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { helpers, notices, TaskStatusCyclerPlugin } = require("./task-status-cycler-harness.cjs");

const vectorFile = path.join(__dirname, "../plugins/task-status-cycler/scripts/fixtures/took/eligibility.json");
const vectors = JSON.parse(fs.readFileSync(vectorFile, "utf8"));
const vector = vectors.cases.find((entry) => !entry.expected.reason);
const OFFER = {
  ok: true,
  past_record: {
    supported: true,
    eligible: true,
    task: { path: vector.identity.path, block_id: vector.identity.block_id, title: "Work item" },
    name: "DEV",
    clock: "on",
    hue: { hue: "violet", display: "DEV" },
    default: { slot: 0, n: 1, answer: "1" },
    slots: [{
      key: "now",
      kind: "now",
      label: "ending now",
      edge: "1453",
      rounded: 0,
      options: [{ n: 1, minutes: 5, verdict: "ok", answer: "1", window: "1450-1455", manual: "x=1" }],
    }],
  },
};

function tookReport(answer = "1") {
  return {
    ok: true,
    task_complete: { note_path: vector.identity.path, block_id: vector.identity.block_id, action: "completed" },
    took: { answer, outcome: answer === "0" ? "consumed" : "recorded", row: answer === "0" ? null : { window: "14:50-14:55" } },
  };
}

function setup(options = {}) {
  const dayText = options.dayText || vector.notes[vector.day_path];
  const disk = { ...vector.notes, [vector.day_path]: dayText };
  const files = new Map(Object.keys(disk).map((filePath) => [filePath, { path: filePath }]));
  const app = {
    isMobile: false,
    vault: {
      adapter: { basePath: "/vault" },
      getAbstractFileByPath: (filePath) => files.get(filePath) || null,
      cachedRead: (file) => Promise.resolve(disk[file.path] ?? null),
    },
    workspace: {
      getLeavesOfType: () => options.leaves || [],
      getActiveFile: () => options.activeFile || null,
    },
    plugins: { plugins: {} },
  };
  const took = {
    version: 1,
    snapshot: () => ({ path: vector.day_path, day: vector.today, text: dayText }),
    open: options.open || (async ({ offer }) => {
      await offer;
      return { answer: "1" };
    }),
  };
  app.plugins.plugins["bob-ledger-tools"] = { api: { took } };
  const plugin = Object.create(TaskStatusCyclerPlugin.prototype);
  plugin.app = app;
  const executable = options.executable || { path: "/bin/bob", identity: "bob-1" };
  const calls = [];
  const injected = {
    resolveBobExecutable: options.resolveBobExecutable || (() => executable),
    isCurrent: options.isCurrent || (() => true),
    bobExecFile: (file, args, commandOptions, callback) => {
      calls.push({ file, args, commandOptions });
      if (options.execFile) return options.execFile(file, args, commandOptions, callback, calls);
      if (args.includes("-T")) callback(null, JSON.stringify(options.tookBody || tookReport(args[args.indexOf("-T") + 1])), "");
      else callback(null, JSON.stringify(options.offerBody || OFFER), "");
      return {};
    },
  };
  const request = {
    identity: vector.identity,
    taskPath: vector.task_path,
    snapshot: { path: vector.day_path, day: vector.today, text: dayText },
    settings: vector.settings || {},
    resolver: helpers.createTookNotesResolver(vector.notes, { catalog: vector.catalog || [], plan: vector.plan || {} }),
    vaultPath: "/vault",
    isCurrent: () => true,
    ...options.request,
  };
  return { app, plugin, injected, request, calls, disk, took };
}

async function ask(fixture) {
  return fixture.plugin.openTookCaptureBeforeClose(fixture.request, fixture.injected);
}

function desktopFixture(t) {
  const fixture = setup();
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "took-bob-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const install = (dir) => {
    const file = path.join(home, dir, "bob");
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "test binary", { mode: 0o755 });
    return fs.realpathSync(file);
  };
  delete fixture.injected.resolveBobExecutable;
  fixture.injected.home = home;
  fixture.injected.env = { PATH: path.join(home, "bin") };
  return { ...fixture, install, api: fixture.app.plugins.plugins["bob-ledger-tools"].api };
}

test("a stripped desktop PATH falls back to Cargo then local bin and fingerprints the file", (t) => {
  const { injected, install } = desktopFixture(t);
  const local = install(".local/bin");
  const cargo = install(".cargo/bin");
  const first = helpers.cyclerTookCaptureExecutableInfo(injected);
  assert.equal(first.path, cargo);
  fs.appendFileSync(cargo, " replacement");
  assert.notEqual(helpers.cyclerTookCaptureExecutableInfo(injected).identity, first.identity);
  fs.unlinkSync(cargo);
  assert.equal(helpers.cyclerTookCaptureExecutableInfo(injected).path, local);
});

test("without a home directory only absolute system fallbacks are probed", (t) => {
  const tried = [];
  t.mock.method(fs, "statSync", (candidate) => {
    tried.push(candidate);
    return { isFile: () => false };
  });
  assert.equal(helpers.cyclerTookCaptureExecutableInfo({ home: "", env: { PATH: "" } }), null);
  assert.deepEqual(tried, ["/opt/homebrew/bin/bob", "/usr/local/bin/bob"]);
});

test("PATH beats automatic ledger discovery and an unavailable stats API", (t) => {
  const { injected, install, api, app } = desktopFixture(t);
  const fallback = install(".cargo/bin");
  const shell = install("bin");
  api.stats = { bobPath: () => ({ path: fallback, source: "candidate" }) };
  assert.equal(helpers.cyclerTookCaptureExecutableInfo(injected, app).path, shell);
  api.stats.bobPath = () => { throw new Error("stats unavailable"); };
  assert.equal(helpers.cyclerTookCaptureExecutableInfo(injected, app).path, shell);
});

test("configured bob wins for the offer and validation until the file becomes unavailable", async (t) => {
  const fixture = desktopFixture(t);
  fixture.install(".cargo/bin");
  const shell = fixture.install("bin");
  const configured = fixture.install("custom");
  fixture.api.stats = { bobPath: () => ({ path: configured, source: "config" }) };
  const result = await ask(fixture);
  assert.equal(result.status, "accepted");
  assert.equal(result.executable.path, configured);
  assert.deepEqual(fixture.calls.map(({ file }) => file), [configured, configured]);
  fs.unlinkSync(configured);
  assert.equal((await ask(fixture)).executable.path, shell);
});

test("Took previews and commits drop bare date commands and preserve explicit clock overrides", async () => {
  for (const date of ["date", "gdate", "date -d 2026-12-16", "2026-12-16 14:53:00"]) {
    const fixture = setup();
    fixture.injected.env = { DATE: date, BOB_NOW: "2026-12-16 14:53:00" };
    const result = await ask(fixture);
    assert.equal(result.status, "accepted");
    await fixture.plugin.runTookCaptureCommit(result.executable.path, result.identity, result.answer,
      result.optionWindow, result.vaultPath, fixture.injected);
    assert.equal(fixture.calls.length, 3);
    for (const { commandOptions: { env } } of fixture.calls) {
      assert.equal(env.DATE, date === "date" || date === "gdate" ? undefined : date);
      assert.equal(env.BOB_NOW, fixture.injected.env.BOB_NOW);
    }
    assert.equal(fixture.injected.env.DATE, date);
  }
});

test("formats nested task locators with capture quoting and omits .md", () => {
  assert.equal(helpers.cyclerTookCaptureToken({ path: "projects/Task List.md", block_id: "done-1" }), '!"projects/Task List":done-1');
  assert.equal(helpers.cyclerTookCaptureToken({ path: "projects/foo.md", block_id: "done-1" }), "!projects/foo:done-1");
  assert.equal(helpers.cyclerTookCaptureToken({ path: "../outside.md", block_id: "done-1" }), null);
});

test("cold probe opens only a matching supported offer and validates the selected answer", async () => {
  const fixture = setup();
  const result = await ask(fixture);
  assert.equal(result.status, "accepted", JSON.stringify(result));
  assert.equal(result.answer, "1");
  assert.equal(result.window, "14:50-14:55");
  assert.equal(result.optionWindow, "1450-1455");
  assert.equal(result.manual, "x=1");
  assert.deepEqual(fixture.calls.map((call) => call.args), [
    ["capture", "--dry-run", "-f", "json", "--", "!tasks:target"],
    ["capture", "--dry-run", "-T", "1", "-f", "json", "--", "!tasks:target"],
  ]);
  for (const call of fixture.calls) {
    assert.equal(call.file, "/bin/bob");
    assert.equal(call.commandOptions.env.BOB_DIR, "/vault");
    assert.equal(call.commandOptions.env.NO_COLOR, "1");
    assert.equal(call.commandOptions.timeout, 12000);
    assert.equal(call.commandOptions.maxBuffer, 2 * 1024 * 1024);
  }
});

test("unversioned capture JSON is accepted and a nonzero ineligible probe bypasses", async () => {
  const supported = setup();
  assert.equal((await ask(supported)).status, "accepted");

  const unsupportedBody = { ok: false, past_record: { supported: true, eligible: false, reason: "running_session" } };
  const unsupported = setup({
    offerBody: unsupportedBody,
    execFile: (_file, _args, _options, callback) => callback(Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify(unsupportedBody), ""),
  });
  const result = await ask(unsupported);
  assert.equal(result.status, "bypass");
  assert.equal(unsupported.calls.length, 1);
});

test("old or inconclusive bob never receives a live Took answer", async () => {
  const mismatched = structuredClone(OFFER);
  mismatched.past_record.task.path = "other/task.md";
  for (const offerBody of [
    { ok: true },
    { ok: true, past_record: { supported: false, eligible: false } },
    mismatched,
  ]) {
    const fixture = setup({ offerBody });
    const result = await ask(fixture);
    assert.equal(result.status, "bypass");
    assert.equal(fixture.calls.length, 1);
  }
});

test("missing bob and an incompatible card API bypass without a live answer", async () => {
  const missing = setup({
    execFile: (_file, _args, _options, callback) => callback(Object.assign(new Error("missing"), { code: "ENOENT" }), "", ""),
  });
  assert.equal((await ask(missing)).status, "bypass");
  assert.equal(missing.calls.length, 1);

  const incompatible = setup();
  incompatible.app.plugins.plugins["bob-ledger-tools"].api.took.version = 2;
  assert.equal((await ask(incompatible)).status, "bypass");
  assert.equal(incompatible.calls.length, 0);
});

test("raw answers return Bob's teaching error, then retain validated answer data", async () => {
  let rawCalls = 0;
  const fixture = setup({ open: async ({ offer, validateRaw }) => {
    await offer;
    const rejected = await validateRaw("bad");
    assert.equal(rejected.ok, false);
    assert.match(rejected.message, /invalid duration/);
    const accepted = await validateRaw("1");
    assert.equal(accepted.ok, true);
    rawCalls += 1;
    return { answer: "1" };
  }, execFile: (_file, args, _options, callback) => {
    if (args.includes("-T") && args[args.indexOf("-T") + 1] === "bad") {
      callback(Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify({ ok: false, error: { message: "invalid duration token" } }), "");
      return;
    }
    callback(null, JSON.stringify(args.includes("-T") ? tookReport("1") : OFFER), "");
  }});
  const result = await ask(fixture);
  assert.equal(rawCalls, 1);
  assert.equal(result.status, "accepted");
  assert.equal(fixture.calls.filter((call) => call.args.includes("-T")).length, 2);
});

test("zero is Bob-validated without a window or invented manual", async () => {
  const fixture = setup({
    open: async ({ offer }) => { await offer; return { answer: "0" }; },
    tookBody: tookReport("0"),
  });
  const result = await ask(fixture);
  assert.equal(result.status, "accepted");
  assert.equal(result.answer, "0");
  assert.equal(result.window, null);
  assert.equal(result.manual, null);
});

test("warm capability opens while its fresh offer is pending and accepts an early digit only after that offer", async () => {
  const fixture = setup();
  assert.equal((await ask(fixture)).status, "accepted");
  let release;
  const warm = setup({
    open: async () => ({ answer: "1" }),
    execFile: (_file, args, _options, callback) => {
      if (!args.includes("-T")) release = () => callback(null, JSON.stringify(OFFER), "");
      else callback(null, JSON.stringify(tookReport("1")), "");
    },
  });
  warm.plugin._tookCaptureCapability = { identity: "bob-1", supported: true };
  const pending = ask(warm);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(warm.calls.length, 1);
  assert.ok(release);
  release();
  assert.equal((await pending).status, "accepted");
});

test("an early digit that Bob marks dirty is shown again with the loaded confirmation card", async () => {
  let release;
  let opens = 0;
  const dirtyOffer = structuredClone(OFFER);
  dirtyOffer.past_record.slots[0].options[0].verdict = "trim";
  dirtyOffer.past_record.slots[0].options[0].message = "This window needs confirmation.";
  const fixture = setup({
    open: async ({ offer }) => {
      opens += 1;
      if (opens === 1) return { answer: "1" };
      assert.deepEqual(await offer, dirtyOffer);
      return { answer: "1" };
    },
    execFile: (_file, args, _options, callback) => {
      if (!args.includes("-T")) release = () => callback(null, JSON.stringify(dirtyOffer), "");
      else callback(null, JSON.stringify(tookReport("1")), "");
    },
  });
  fixture.plugin._tookCaptureCapability = { identity: "bob-1", supported: true };
  const pending = ask(fixture);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(opens, 1);
  release();
  assert.equal((await pending).status, "accepted");
  assert.equal(opens, 2);
});

test("cancel while a warm preview is pending is handled and cannot fall through", async () => {
  const fixture = setup({ open: async () => ({ cancel: true }) });
  fixture.plugin._tookCaptureCapability = { identity: "bob-1", supported: true };
  const result = await ask(fixture);
  assert.equal(result.status, "cancelled");
  assert.equal(fixture.calls.length, 1);
  assert.equal(fixture.calls.some((call) => call.args.includes("-T")), false);
});

test("a task or executable switch after the offer cancels without a Took validation", async () => {
  let current = true;
  const fixture = setup({
    isCurrent: () => current,
    open: async ({ offer }) => {
      await offer;
      current = false;
      return { answer: "1" };
    },
  });
  const result = await ask(fixture);
  assert.equal(result.status, "cancelled");
  assert.equal(fixture.calls.length, 1);

  let identity = "bob-1";
  const replaced = setup({
    resolveBobExecutable: () => ({ path: "/bin/bob", identity }),
    open: async ({ offer }) => { await offer; identity = "bob-2"; return { answer: "1" }; },
  });
  const replacedResult = await ask(replaced);
  assert.equal(replacedResult.status, "cancelled");
  assert.equal(replaced.calls.length, 1);
});

test("capability cache is invalidated when bob's path or file identity changes", async () => {
  let executable = { path: "/bin/bob", identity: "bob-1" };
  const fixture = setup({ resolveBobExecutable: () => executable });
  assert.equal((await ask(fixture)).status, "accepted");
  executable = { path: "/bin/bob", identity: "bob-replaced" };
  assert.equal((await ask(fixture)).status, "accepted");
  executable = { path: "/opt/bob", identity: "bob-new-path" };
  assert.equal((await ask(fixture)).status, "accepted");
  assert.deepEqual(fixture.calls.map((call) => call.file), [
    "/bin/bob", "/bin/bob",
    "/bin/bob", "/bin/bob",
    "/opt/bob", "/opt/bob",
  ]);
});

test("every open split is inspected and divergent buffers bypass before the card", () => {
  const first = { file: { path: "tasks.md" }, editor: { getValue: () => "one" } };
  const second = { file: { path: "tasks.md" }, editor: { getValue: () => "two" } };
  const checked = helpers.cyclerTookCaptureViews({ workspace: { getLeavesOfType: () => [] } }, {
    taskPath: "tasks.md",
    snapshot: { path: vector.day_path },
  }, { views: [first, second] });
  assert.deepEqual(checked, { ok: false, reason: "divergent_views" });
});

test("agreed dirty buffers are read without pre-card saves, but unsafe saves bypass", async () => {
  const dirtyTask = vector.notes[vector.task_path].replace("Work item", "Edited work item");
  const safe = setup();
  safe.app.workspace.getLeavesOfType = () => [{
    view: {
      file: { path: vector.task_path },
      editor: { getValue: () => dirtyTask },
      save: async () => { throw new Error("must not save before asking"); },
    },
  }];
  const safeResult = await ask(safe);
  assert.equal(safeResult.status, "accepted");
  assert.equal(safe.calls.length, 2);

  const unsafe = setup();
  unsafe.app.workspace.getLeavesOfType = () => [{
    view: { file: { path: vector.task_path }, editor: { getValue: () => dirtyTask } },
  }];
  const unsafeResult = await ask(unsafe);
  assert.equal(unsafeResult.status, "bypass");
  assert.equal(unsafeResult.reason, "unsafe_to_save");
  assert.equal(unsafe.calls.length, 0);
});

test("ineligible local task, missing plugin, and mobile host all use ordinary close", async () => {
  const ineligible = setup({ request: { taskPath: "missing.md", identity: { path: "missing.md", block_id: "nope" } } });
  assert.equal((await ask(ineligible)).status, "bypass");
  assert.equal(ineligible.calls.length, 0);

  const noPlugin = setup();
  delete noPlugin.app.plugins.plugins["bob-ledger-tools"];
  assert.equal((await ask(noPlugin)).status, "bypass");
  const mobile = setup();
  mobile.injected.mobile = true;
  assert.equal((await ask(mobile)).status, "bypass");
});

// A Pomodoro is running from 10:25, so Bob's first slot ends there.
const TIMER_DAY = vector.notes[vector.day_path].replace("## Pomodoros\n", "## Pomodoros\n\n- [ ] (**1025-1050** [t:: 25m]) — PLAN\n  - [[plan#^now]]\n");
const REFUSED = { ok: true, past_record: { supported: true, eligible: false, reason: "running_session" } };

function timerOffer(option = {}, gap) {
  const offer = structuredClone(OFFER);
  Object.assign(offer.past_record, {
    default: { slot: 0, n: 1, answer: "1~1025+" },
    zero: { disposition: "joined", label: "no new session · joins PLAN", guard: "abc123" },
    slots: [{
      key: "before_running", kind: "before_running", label: "before PLAN 1025", edge: "1025", rounded: 0,
      ...(gap ? { gap } : {}),
      options: [{ n: 1, minutes: 5, verdict: "ok", answer: "1~1025+", window: "1020-1025", manual: "x=1~1025+", ...option }],
    }],
  });
  return offer;
}

function timerSetup(options = {}) {
  assert.notEqual(TIMER_DAY, vector.notes[vector.day_path]);
  return setup({ dayText: TIMER_DAY, offerBody: timerOffer(), ...options });
}

function heldExec(offers, held) {
  return (_file, args, _options, callback) => {
    if (args.includes("-T")) callback(null, JSON.stringify(tookReport(args[args.indexOf("-T") + 1])), "");
    else held.push(() => callback(null, JSON.stringify(offers.shift()), ""));
  };
}

const settleTurn = () => new Promise((resolve) => setImmediate(resolve));

test("with a timer open the card waits for Bob until this executable has offered `zero`", async () => {
  let executable = { path: "/bin/bob", identity: "bob-1" };
  const held = [];
  const opened = [];
  const fixture = timerSetup({
    resolveBobExecutable: () => executable,
    execFile: heldExec([timerOffer(), timerOffer(), timerOffer()], held),
    open: async ({ offer, provisional }) => { opened.push(provisional.slotLabel); await offer; return { cancel: true }; },
  });
  // An idle offer from an older Bob proves nothing about timers.
  fixture.plugin._tookCaptureCapability = { identity: "bob-1", supported: true };
  const attempt = async (early) => {
    opened.length = 0;
    const pending = ask(fixture);
    await settleTurn();
    assert.equal(opened.length, early ? 1 : 0);
    held.shift()();
    assert.equal((await pending).status, "cancelled");
    assert.deepEqual(opened, ["checking today's times"]);
  };
  await attempt(false);
  await attempt(true);
  executable = { path: "/bin/bob", identity: "bob-replaced" };
  await attempt(false);
});

test("future, childless and saved-only timers wait for Bob, while an idle day still opens early", async () => {
  const idle = vector.notes[vector.day_path];
  const row = (text) => idle.replace("## Pomodoros\n", `## Pomodoros\n\n${text}\n`);
  const cases = [
    ["idle", idle, idle, true],
    ["future", row("- [ ] (**2300-2325**) — PLAN\n  - [[plan#^now]]"), null, false],
    ["childless", row("- [ ] (**1025-1050**) — PLAN"), null, false],
    ["saved only", idle, TIMER_DAY, false],
  ];
  for (const [name, live, saved, early] of cases) {
    const held = [];
    let opened = 0;
    const fixture = setup({
      dayText: saved || live,
      execFile: heldExec([OFFER], held),
      open: async ({ provisional }) => {
        opened += 1;
        assert.equal("slotLabel" in provisional, !early, name);
        return { cancel: true };
      },
    });
    if (saved && saved !== live) {
      fixture.request.view = { file: { path: vector.day_path }, editor: { getValue: () => live }, save: async () => {} };
      fixture.request.snapshot = { ...fixture.request.snapshot, text: live };
    }
    fixture.plugin._tookCaptureCapability = { identity: "bob-1", supported: true };
    const pending = ask(fixture);
    await settleTurn();
    assert.equal(opened, early ? 1 : 0, name);
    held.shift()();
    assert.equal((await pending).status, "cancelled", name);
    assert.equal(opened, 1, name);
  }
});

test("a timer refusal closes normally only while the task is still selected", async () => {
  for (const current of [true, false]) {
    const held = [];
    let selected = true;
    const fixture = timerSetup({
      execFile: heldExec([REFUSED], held),
      isCurrent: () => selected,
      open: async () => assert.fail("no card"),
    });
    const pending = ask(fixture);
    await settleTurn();
    selected = current;
    held.shift()();
    assert.equal((await pending).status, current ? "bypass" : "cancelled");
    assert.equal(fixture.calls.length, 1);
  }
});

test("an early key takes the same number in Bob's first slot, but only when that choice is clean", async () => {
  const gap = { start: "10:05", end: "10:25", minutes: 20, note: "Late swings" };
  for (const [name, offer, reopens] of [
    ["clean", timerOffer(), false],
    ["trim", timerOffer({ verdict: "trim", answer: "1~1+!" }), true],
    ["noted gap", timerOffer({}, gap), true],
    ["refusal", timerOffer({ verdict: "refuse", answer: undefined, window: undefined }), true],
    ["missing", timerOffer({ n: 2 }), true],
  ]) {
    const held = [];
    let opens = 0;
    const fixture = timerSetup({
      execFile: heldExec([offer], held),
      open: async () => { opens += 1; return opens === 1 ? { answer: "1" } : { answer: "2~1025+" }; },
    });
    fixture.plugin._tookCaptureCapability = { identity: "bob-1", supported: true, timers: true };
    const pending = ask(fixture);
    await settleTurn();
    held.shift()();
    const result = await pending;
    assert.equal(result.status, "accepted", name);
    assert.equal(opens, reopens ? 2 : 1, name);
    assert.equal(result.answer, reopens ? "2~1025+" : "1~1025+", name);
    assert.deepEqual(fixture.calls.slice(1).map(({ args }) => args[3]), [result.answer], name);
  }
});

test("a `=` edit typed before the offer keeps its own words", async () => {
  const held = [];
  const fixture = timerSetup({
    execFile: heldExec([timerOffer()], held),
    open: async ({ validateRaw }) => {
      assert.equal((await validateRaw("1")).ok, true);
      return { answer: "1" };
    },
  });
  fixture.plugin._tookCaptureCapability = { identity: "bob-1", supported: true, timers: true };
  const pending = ask(fixture);
  await settleTurn();
  held.shift()();
  assert.equal((await pending).answer, "1");
});

test("`0` checks the destination Bob offered and says so when it changed", async () => {
  const open = async ({ offer }) => { await offer; return { answer: "0" }; };
  const fixture = timerSetup({ open });
  const result = await ask(fixture);
  assert.equal(result.status, "accepted");
  assert.equal(result.zeroGuard, "abc123");
  assert.deepEqual(fixture.calls[1].args,
    ["capture", "--dry-run", "-T", "0", "--expect-took-zero", "abc123", "-f", "json", "--", "!tasks:target"]);

  notices.length = 0;
  const message = "the timer changed; 0 now means no session";
  const changed = timerSetup({ open, execFile: (_file, args, _options, callback) => {
    if (!args.includes("-T")) callback(null, JSON.stringify(timerOffer()), "");
    else callback(Object.assign(new Error("exit 1"), { code: 1 }), JSON.stringify({ ok: false, error: { code: "took_zero_changed", message } }), "");
  } });
  assert.equal((await ask(changed)).status, "cancelled");
  assert.deepEqual(notices, [message]);
});
