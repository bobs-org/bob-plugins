// Run the optional disk-backed cases with BOB_TOOK_TEST_BIN=/path/to/debug/bob.
// The normal unit list never resolves or spawns the user's installed bob.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  TaskStatusCyclerPlugin, ledgerToolsHelpers, createInMemoryObsidianApp,
  createTextEditor, attachActiveMarkdownView, registerTaskToggleVimAction,
  flushAsyncActions, notices,
} = require("./task-status-cycler-harness.cjs");

const DAY = "2026-12-16";
const DAILY = "2026/20261216.md";
const FIX = "## Pomodoros\n\n- [x] (**1345-1355** [t:: 10m]) — FIX\n  - ~~[[sase#^fix]]~~\n";
const PLACEHOLDER = "- [ ] () — READ\n";
const SELECTED = "  - [[dev#^read]]\n    - Keep this note\n";
const SIBLING = "  - [[job#^other]]\n";
const LEDGER = FIX + PLACEHOLDER + SELECTED + SIBLING;
const TIMED = "- [ ] (**1450-1515**) — READ\n";
const TASK = "- [ ] #task Read report ^read\n";
const RECORDED = "- [x] (**1450-1455** [t:: 5m]) — READ\n  - 🍅 ~~[[dev#^read]]~~\n    - Keep this note\n";

function buffer(text, line) {
  const editor = createTextEditor(text, { line, ch: 8 });
  editor.setValue = (value) => editor.replaceRange(value, { line: 0, ch: 0 },
    { line: editor.lastLine(), ch: editor.getLine(editor.lastLine()).length });
  return editor;
}

function fixture({ day = LEDGER, task = TASK, extra = {}, active = DAILY, line = 5 } = {}) {
  const notes = {
    [DAILY]: day, "dev.md": task, "job.md": "- [ ] #task Other ^other\n",
    "sase.md": "- [x] #task Finished ^fix\n", ...extra,
  };
  const harness = createInMemoryObsidianApp(notes);
  const plugin = new TaskStatusCyclerPlugin();
  const editor = buffer(notes[active], line);
  const { view, file } = attachActiveMarkdownView(plugin, harness, editor, active);
  const { vault, workspace, plugins } = plugin.app;
  view.save = async () => vault.modify(file, editor.getValue());
  workspace.getLeavesOfType = () => [{ view }];
  plugin.getCompletionDateString = () => DAY;
  plugin.getWitnessClock = () => ({ date: DAY, minute: DAY + "T14:53" });
  const api = plugins.plugins["bob-ledger-tools"].api;
  api.taskInstants = ledgerToolsHelpers.createTaskInstantsApi();
  const action = registerTaskToggleVimAction(plugin);
  async function press(command = false) {
    let pending;
    const handle = plugin.handleActiveTaskBlockLinkOpenDone;
    plugin.handleActiveTaskBlockLinkOpenDone = function (...args) {
      pending = handle.apply(this, args);
      return pending;
    };
    try {
      if (command) {
        assert.equal(plugin.handleToggleOpenDoneCommand(true, editor, view), true);
        assert.equal(pending, undefined);
        assert.equal(plugin.handleToggleOpenDoneCommand(false, editor, view), true);
      } else action({});
      assert.ok(pending, "expected a selected Task Link gesture");
      const result = await pending;
      await flushAsyncActions();
      return result;
    } finally {
      plugin.handleActiveTaskBlockLinkOpenDone = handle;
    }
  }
  return { plugin, notes, editor, view, file, vault, api, action, press, read: harness.getSource };
}

function diskFixture(t, options, answer, now = "14:53") {
  const f = fixture(options);
  f.plugin.getWitnessClock = () => ({ date: DAY, minute: DAY + "T" + now });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "took-link-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const vaultDir = path.join(root, "vault");
  const write = (name, text) => {
    const file = path.join(vaultDir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  for (const [name, body] of Object.entries(f.notes)) write(name, body);
  write(".obsidian/plugins/obsidian-tasks-plugin/data.json", JSON.stringify({
    globalFilter: "#task",
    statusSettings: {
      coreStatuses: [{ symbol: " ", name: "Ready", type: "TODO" }, { symbol: "x", name: "Done", type: "DONE" }],
      customStatuses: [{ symbol: "*", name: "Next", type: "ON_HOLD" }],
    },
  }));
  f.read = (name) => fs.readFileSync(path.join(vaultDir, name), "utf8");
  Object.assign(f.vault, {
    adapter: { basePath: vaultDir },
    read: async (file) => f.read(file.path),
    cachedRead: async (file) => f.read(file.path),
    modify: async (file, text) => write(file.path, text),
    process: async (file, transform) => write(file.path, transform(f.read(file.path))),
  });
  const env = {
    BOB_NOW: DAY + " " + now + ":00", BOB_DAY_FILE: path.join(vaultDir, DAILY),
    BOB_CONFIG_FILE: path.join(root, "missing-config"), BOB_MAX_THREADS: "2",
    BOB_REF_JOBS_KICK: "off", BOB_GMAIL_KICK: "off",
    XDG_STATE_HOME: path.join(root, "state"), XDG_CACHE_HOME: path.join(root, "cache"),
    PATH: path.dirname(path.resolve(process.env.BOB_TOOK_TEST_BIN)) + path.delimiter + process.env.PATH,
  };
  for (const [name, value] of Object.entries(env)) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => { if (old === undefined) delete process.env[name]; else process.env[name] = old; });
  }
  f.calls = [];
  for (const method of ["runTookCaptureProcess", "runTookCaptureCommit"]) {
    const run = f.plugin[method].bind(f.plugin);
    f.plugin[method] = async (...args) => {
      assert.equal(args[0], fs.realpathSync(process.env.BOB_TOOK_TEST_BIN));
      const result = await run(...args);
      f.calls.push([method, args[2], result.ok, result.body?.code, result.stderr]);
      return result;
    };
  }
  f.api.took = {
    version: 1,
    snapshot: () => ({ path: DAILY, day: DAY, text: f.read(DAILY) }),
    open: async ({ offer }) => {
      const body = await offer;
      assert.equal(body.past_record.task.block_id, "read");
      f.offer = body.past_record;
      return answer === "cancel" ? { cancel: true } : { answer: typeof answer === "function" ? answer(f.offer) : answer };
    },
  };
  return f;
}

if (process.env.BOB_TOOK_TEST_BIN) {
  test("local bob records only the selected READ link after the picker and reopens it once", async (t) => {
    const f = diskFixture(t, { extra: { "next.md": "- [*] #task Next ^pick\n" } }, "1");
    const picked = "  - [[next#^pick]]\n";
    f.plugin.planAndApplySuccessorsNow = async () => {
      assert.equal(f.editor.getValue(), LEDGER);
      f.editor.setValue(LEDGER + picked);
      return { unblocked: [] };
    };
    const result = await f.press();
    assert.equal(result.changed, true, JSON.stringify(f.calls));
    const after = FIX + RECORDED + PLACEHOLDER + SIBLING + picked;
    assert.equal(f.read(DAILY).split("\n## Gaps\n")[0], after, JSON.stringify(f.calls));
    assert.equal(f.editor.getValue(), f.read(DAILY));
    assert.match(f.read("dev.md"), /\[x\].*\[closed_at:: 2026-12-16T14:53\]/);
    assert.deepEqual(f.calls.map((call) => call.slice(0, 3)), [
      ["runTookCaptureProcess", null, true], ["runTookCaptureProcess", "1", true],
      ["runTookCaptureCommit", "1", true],
    ]);
    f.editor.setCursor(5, 8);
    assert.equal((await f.press(true)).changed, true);
    assert.equal(f.read(DAILY), LEDGER + picked);
    assert.equal(f.editor.getValue(), LEDGER + picked);
    assert.equal(f.read("dev.md"), TASK);
    assert.equal(f.plugin._tookCaptureReceipts.size, 0);
  });

  test("local bob records an untyped task under an unnamed placeholder and takes it back on reopen", async (t) => {
    const day = FIX + "- [ ] ()\n" + SELECTED;
    const f = diskFixture(t, { day }, "1");
    assert.equal((await f.press()).changed, true, JSON.stringify(f.calls));
    const after = FIX + "- [x] (**1450-1455** [t:: 5m])\n  - 🍅 ~~[[dev#^read]]~~\n    - Keep this note\n";
    assert.equal(f.read(DAILY).split("\n## Gaps\n")[0], after, JSON.stringify(f.calls));
    assert.equal(f.editor.getValue(), f.read(DAILY));
    assert.equal(f.plugin._tookCaptureReceipts.size, 1);
    f.editor.setCursor(5, 8);
    assert.equal((await f.press(true)).changed, true);
    assert.equal(f.read(DAILY), day);
    assert.equal(f.editor.getValue(), day);
    assert.equal(f.read("dev.md"), TASK);
    assert.equal(f.plugin._tookCaptureReceipts.size, 0);
  });

  test("local bob records the aliased embed once while the cycler closes its child", async (t) => {
    const f = diskFixture(t, {
      day: LEDGER.replace("[[dev#^read]]", "![[dev#^read|Report]]"),
      task: TASK + "  - ![[child#^child]]\n",
      extra: { "child.md": "- [ ] #task Child ^child\n" },
    }, "1");
    assert.equal((await f.press(true)).changed, true);
    assert.match(f.read("child.md"), /^- \[x\]/);
    assert.equal(f.calls.filter(([name]) => name === "runTookCaptureCommit").length, 1, JSON.stringify(f.calls));
    assert.match(f.read(DAILY), /1450-1455.*READ\n.*dev#\^read.*\n    - Keep this note/);
    assert.ok(f.read(DAILY).includes(PLACEHOLDER + SIBLING));
  });

  test("local bob consumes zero with notes and leaves the sibling", async (t) => {
    const f = diskFixture(t, {}, "0");
    assert.equal((await f.press(true)).changed, true);
    assert.equal(f.calls.filter(([name]) => name === "runTookCaptureCommit").length, 1, JSON.stringify(f.calls));
    assert.match(f.read(DAILY), /Keep this note/);
    assert.ok(f.read(DAILY).includes(SIBLING));
    assert.doesNotMatch(f.read(DAILY), /1450-1455/);
    assert.equal(f.plugin._tookCaptureReceipts.size, 1);
  });

  test("local bob records off-clock and preserves an edited ledger on linked reopen", async (t) => {
    const f = diskFixture(t, { task: TASK.replace("#task", "#task #off") }, "1");
    assert.equal((await f.press()).changed, true);
    assert.match(f.read(DAILY), /1450-1455\*\* \[off:: 5m\]/, JSON.stringify(f.calls));
    f.editor.setValue(f.editor.getValue() + "A later note\n");
    await f.view.save();
    f.editor.setCursor(5, 8);
    assert.equal((await f.press()).changed, true);
    assert.match(f.editor.getValue(), /1450-1455.*\n[\s\S]*A later note/);
    assert.match(f.read("dev.md"), /^- \[ \]/);
    assert.ok(notices.some((message) => /stays recorded/.test(message)));
  });

  test("local bob cancellation leaves all bytes untouched", async (t) => {
    const f = diskFixture(t, {}, "cancel");
    assert.deepEqual(await f.press(), { resolved: true, changed: false });
    assert.equal(f.calls.length, 1);
    assert.equal(f.editor.getValue(), LEDGER);
    assert.equal(f.read(DAILY), LEDGER);
    assert.equal(f.read("dev.md"), TASK);
  });

  // The close that started this: PLAN was running, and the closed task was
  // planned under a later placeholder.
  const early = FIX.replace("1345-1355", "0955-1005");
  const plan = "- [ ] (**1025-1050** [t:: 25m]) — PLAN\n  - [[job#^other]]\n";
  const reported = early + plan + PLACEHOLDER + SELECTED;
  const pomodoros = (f) => f.read(DAILY).split("\n## Gaps\n")[0];
  const digit = (offer) => {
    assert.equal(offer.slots[0].label, "before PLAN 1025");
    return offer.slots[0].options[0].answer;
  };
  for (const [name, answer, after, notice] of [
    ["records before the timer", digit,
      early + RECORDED.replace("1450-1455", "1020-1025") + plan, "Took 10:20–10:25 recorded"],
    ["moves the link into the timer on 0", "0",
      early + plan + "  - ~~[[dev#^read]]~~\n    - Keep this note\n", "Done · joined PLAN · no new session"],
  ]) {
    for (const active of [DAILY, "dev.md"]) {
      test(`local bob ${name} from ${active} and takes it back on reopen`, async (t) => {
        const f = diskFixture(t, { day: reported, active, line: active === DAILY ? 7 : 0 }, answer, "10:30");
        const gesture = () => active === DAILY ? f.press() : pressTask(f);
        notices.length = 0;
        await gesture();
        assert.equal(pomodoros(f), after, JSON.stringify(f.calls));
        assert.match(f.read("dev.md") === TASK ? f.editor.getValue() : f.read("dev.md"), /^- \[x\]/);
        assert.ok(notices.includes(notice), notices.join(" | "));
        if (active === DAILY) f.editor.setCursor(f.editor.getValue().split("\n").findIndex((line) => line.includes("dev#^read")), 8);
        await gesture();
        assert.equal(f.read(DAILY), reported);
        assert.equal(f.plugin._tookCaptureReceipts.size, 0);
      });
    }
  }
}

// Ctrl+Enter on the task line itself.
async function pressTask(f) {
  // No Tasks command, so the cycler writes the dated close itself.
  f.plugin.app.commands = { commands: {}, executeCommandById: () => false };
  const result = await f.plugin.runCtrlEnterTaskRowGesture({
    editor: f.editor, activeFile: f.file, view: f.view, taskStatus: f.plugin.getActiveTaskStatus(f.editor),
  });
  await flushAsyncActions();
  await f.view.save();
  return result;
}

function accepted(input) {
  return {
    status: "accepted", answer: "1", window: "1450-1455", identity: input.identity,
    day: DAY, dayPath: DAILY, taskPath: "dev.md", bulletLine: 5,
    bulletText: SELECTED.split("\n")[0], resolver: input.resolver,
  };
}

test("plain and embedded selections ask once after Mail and settle only the root before the pin and gap", async () => {
  for (const embedded of [false, true]) {
    const day = LEDGER.replace("[[dev#^read]]", (embedded ? "!" : "") + "[[dev#^read|Report]]");
    const f = fixture({
      day, task: TASK.replace("report", "report [[Mail]]") + "  - ![[child#^child]]\n",
      extra: { "child.md": "- [ ] #task Child ^child\n", "Mail.md": "---\ntype: mail\n---\n" },
    });
    const order = [];
    const jump = { path: "job.md", blockId: "other" };
    f.plugin.app.metadataCache.getFileCache = (file) =>
      file.path === "Mail.md" ? { frontmatter: { type: "[[mail]]" } } : null;
    f.plugin.app.plugins.plugins["bob-navigation-hotkeys"] = {
      api: { version: 3, mailCloseGuard: { version: 1, confirm: async (targets) => {
        order.push("mail");
        const t = targets.map(({ path, line, after }) => ({ p: path, l: line, a: after }));
        return { confirmed: true, token: "mc1." + Buffer.from(JSON.stringify({ t })).toString("base64url") };
      } } },
    };
    f.plugin.openTookCaptureBeforeClose = async (input) => {
      order.push("card");
      assert.equal(input.identity.block_id, "read");
      assert.equal(f.read("dev.md"), f.notes["dev.md"]);
      assert.equal(f.read("child.md"), f.notes["child.md"]);
      return accepted(input);
    };
    f.plugin.finalizeClosedTasks = async (closed, context) => {
      order.push(closed.map(({ blockId }) => blockId).join(","));
      assert.equal(context.tookRetirementIdentity.blockId, "read");
      assert.equal(context.tookDayPath, DAILY);
      assert.equal(context.successorJumpTarget, "return");
      context.successorJumpBox.jump = jump;
      return { jump };
    };
    f.plugin.settleTookCaptureAfterClose = async (choice) => {
      order.push("capture-" + choice.identity.block_id);
      assert.equal(f.editor.getValue(), day);
      assert.match(f.read("dev.md"), /^- \[x\]/);
      return { status: "recorded", window: "14:50–14:55", gap_note: { offer: { id: 1 } } };
    };
    f.plugin.presentTookCaptureResult = () => order.push("receipt");
    f.plugin.landSuccessorJump = async ({ jump: pin }) => {
      assert.deepEqual(pin, jump);
      await flushAsyncActions();
      order.push("pin");
    };
    f.api.gapNotes = { open: async ({ offer }) => order.push("gap-" + offer.id) };
    assert.equal((await f.press(embedded)).changed, true);
    assert.deepEqual(order, ["mail", "card", embedded ? "child,read" : "read", "capture-read", "receipt", "pin", "gap-1"]);
    assert.equal(f.read("child.md").startsWith("- [x]"), embedded);
  }
});

test("decline, cancellation, a busy gesture and a failed close all consume the key without completing the parent", async () => {
  for (const reason of ["mail", "cancel", "busy", "failed-write", "throw"]) {
    const f = fixture();
    const calls = [];
    f.plugin.completeActivePomodoroTask = async () => calls.push("parent");
    f.plugin.confirmCyclerMailCloseForResolvedClose = async () => ({ confirmed: reason !== "mail" });
    f.plugin.settleTookCaptureAfterClose = async () => calls.push("commit");
    f.plugin.openTookCaptureBeforeClose = async (input) => {
      calls.push("ask");
      if (reason === "throw") throw new Error("card failed");
      return reason === "cancel" ? { status: "cancelled" } : accepted(input);
    };
    f.plugin.replaceResolvedTranscludedTaskLine = async () => { calls.push("write"); return false; };
    f.plugin.ctrlEnterGestureBusy = reason === "busy";
    if (reason === "busy") {
      assert.deepEqual(await f.plugin.handleActiveTaskBlockLinkOpenDone(f.editor, f.file),
        { resolved: true, changed: false });
      f.action({});
      await flushAsyncActions();
    } else {
      assert.deepEqual(await f.press(), { resolved: true, changed: false });
      assert.equal(f.plugin.ctrlEnterGestureBusy, false);
    }
    assert.deepEqual(calls, ["mail", "busy"].includes(reason) ? [] :
      reason === "failed-write" ? ["ask", "write"] : ["ask"], reason);
    assert.equal(f.editor.getValue(), LEDGER);
    assert.equal(f.read("dev.md"), TASK);
  }
});

test("unresolved plain fallback survives, unresolved embeds and closed parents stay untouched", async () => {
  for (const [token, closed, expected] of [["[[missing#^x]]", false, 1], ["![[missing#^x]]", false, 0], ["[[missing#^x]]", true, 0]]) {
    const f = fixture({ day: LEDGER.replace("[[dev#^read]]", token).replace("[ ] ()", closed ? "[x] ()" : "[ ] ()") });
    let parents = 0;
    f.plugin.completeActivePomodoroTask = async () => { parents += 1; };
    assert.equal((await f.press()).resolved, false);
    assert.equal(parents, expected);
  }
});

test("recurring linked closes and refusals stay on taskRecur even for an embed", async () => {
  for (const embedded of [false, true]) {
    for (const ok of [false, true]) {
      const day = embedded ? LEDGER.replace("[[dev", "![[dev") : LEDGER;
      const task = TASK.replace(" ^read", " [repeat:: every day] ^read");
      const f = fixture({ day, task });
      const calls = [];
      f.api.taskRecur = { version: 1, commitClose: async ({ file, line, kind }) => {
        calls.push([file.path, line, kind]);
        if (ok) await f.vault.modify(file, task.replace("[ ]", "[x]"));
        return { ok, message: "kept" };
      } };
      f.plugin.openTookCaptureBeforeClose = async () => calls.push("card");
      f.plugin.app.commands = { executeCommandById: () => calls.push("Tasks") };
      f.plugin.replaceResolvedTranscludedTaskLineInVault = () => calls.push("local");
      f.plugin.completeActivePomodoroTask = async () => calls.push("parent");
      assert.deepEqual(await f.press(embedded), { resolved: true, changed: ok });
      assert.deepEqual(calls, [["dev.md", 0, "done"]]);
      assert.equal(f.read("dev.md"), ok ? task.replace("[ ]", "[x]") : task);
      assert.equal(f.editor.getLine(5).includes("~~"), ok);
    }
  }
});

test("the selected occurrence outside the handed bullet still strikes, except on a managed line", async () => {
  for (const prefix of ["", "⛓️ **DEPENDS ON:** ", "🧱 **BLOCKS:** ", "🪢 **LINKS:** ", "🪢 **LINKED FROM:** "]) {
    const line = "  - " + prefix + "[[dev#^read]]";
    const f = fixture({ active: "note.md", line: 1, extra: { "note.md": "- [ ] #task Parent\n" + line } });
    f.plugin.openTookCaptureBeforeClose = async (input) => accepted(input);
    let settled = 0;
    f.plugin.settleTookCaptureAfterClose = async () => { settled += 1; return { status: "consumed" }; };
    assert.equal((await f.press()).changed, true);
    assert.equal(settled, 1);
    assert.equal(f.editor.getLine(1), prefix ? line : "  - ~~[[dev#^read]]~~");
    assert.equal(f.read(DAILY), LEDGER);
  }
});

test("linked reopen takes back recorded time before ordinary reference, selection and successor restoration", async () => {
  const f = fixture({
    day: FIX + RECORDED + PLACEHOLDER + SIBLING,
    task: "- [x] #task Read report [completion:: " + DAY + "] ^read\n",
  });
  bridge(f);
  const order = [];
  f.plugin.takeBackTookCaptureOnReopen = async ({ identity }) => {
    order.push("take-back-" + identity.blockId);
    assert.equal(f.read("dev.md"), TASK);
    return { status: "restored" };
  };
  f.plugin.restoreReopenedTaskReferences = async () => order.push("restore");
  f.plugin.unstrikeActiveSelectedTaskBlockLink = async () => order.push("unstrike");
  f.plugin.consumeSuccessorReopenReceipt = async () => order.push("successors");
  assert.equal((await f.press(true)).changed, true);
  assert.deepEqual(order, ["take-back-read", "restore", "unstrike", "successors"]);
});

function bridge(f, { open, legacy, offer } = {}) {
  f.vault.adapter = { basePath: "/test-only" };
  const calls = [];
  const injected = {
    resolveBobExecutable: () => ({ path: "/test/bob", identity: "test-1" }),
    bobExecFile: (_exe, args, _opts, done) => {
      calls.push(args);
      if (!args.includes("--dry-run")) {
        done(new Error("refused"), JSON.stringify({ ok: false, code: "took_not_applicable", message: "Cannot record" }), "");
      } else if (!args.includes("-T")) {
        done(null, JSON.stringify(offer ? offer() : legacy ? { ok: true } : {
          ok: true,
          past_record: {
            supported: true, eligible: true, task: { path: "dev.md", block_id: "read" },
            slots: [{ options: [{ n: 1, minutes: 5, verdict: "ok", answer: "1", window: "1450-1455", manual: "x=1" }] }],
          },
        }), "");
      } else {
        done(null, JSON.stringify({
          ok: true, task_complete: { note_path: "dev.md", block_id: "read", action: "completed" },
          took: { answer: "1", row: { window: "1450-1455" } },
        }), "");
      }
    },
  };
  for (const name of ["openTookCaptureBeforeClose", "settleTookCaptureAfterClose"]) {
    const run = f.plugin[name].bind(f.plugin);
    f.plugin[name] = (input) => run(input, injected);
  }
  f.api.took = {
    version: 1, snapshot: () => ({ path: DAILY, day: DAY, text: f.read(DAILY) }),
    open: open || (async ({ offer }) => { await offer; return { answer: "1" }; }),
  };
  return calls;
}

test("an older executable and a link under the timer use ordinary linked completion; another day's ledger never prompts", async () => {
  for (const reason of ["legacy", "timer", "yesterday"]) {
    const yesterday = "2026/20261215.md";
    const f = fixture({
      day: reason === "timer" ? LEDGER.replace(PLACEHOLDER, TIMED) : LEDGER,
      active: reason === "yesterday" ? yesterday : DAILY,
      extra: { [yesterday]: LEDGER },
    });
    const calls = bridge(f, { legacy: reason === "legacy" });
    assert.equal((await f.press()).changed, true);
    assert.equal(calls.length, reason === "legacy" ? 1 : 0);
    assert.match(f.read("dev.md"), /^- \[x\]/);
    assert.equal(f.editor.getLine(5), "  - ~~[[dev#^read]]~~");
    assert.equal(f.editor.getLine(4) + "\n", reason === "timer" ? TIMED : PLACEHOLDER);
  }
});

test("an older bob closes once without a card while another timer runs", async () => {
  const offered = { supported: true, eligible: true, task: { path: "dev.md", block_id: "read" },
    slots: [{ options: [{ n: 1, minutes: 5, verdict: "ok", answer: "1", window: "1450-1455" }] }] };
  const refused = { supported: true, eligible: false, reason: "running_session" };
  for (const active of [DAILY, "dev.md"]) {
    for (const before of ["cold", "idle offer", "timer refusal"]) {
      const f = fixture({ active, line: active === DAILY ? 5 : 0 });
      const press = () => active === DAILY ? f.press() : pressTask(f);
      const setDay = async (text) => {
        await f.vault.modify({ path: DAILY }, text);
        if (active === DAILY) f.editor.setValue(text);
      };
      let past = offered;
      let cards = 0;
      const calls = bridge(f, { offer: () => ({ ok: true, past_record: past }), open: async ({ offer }) => {
        cards += 1;
        await offer;
        return { cancel: true };
      } });
      if (before === "idle offer") {
        await press();
        assert.equal(cards, 1);
      }
      past = refused;
      await setDay(LEDGER + TIMED);
      if (active === DAILY) f.editor.setCursor(5, 8);
      if (before === "timer refusal") {
        await f.plugin.openTookCaptureBeforeClose({
          identity: { path: "dev.md", block_id: "read" }, taskPath: "dev.md", originPath: active,
          resolver: { resolve: (_from, link) => link + ".md" },
        });
        assert.equal(calls.length, 1);
      }
      cards = 0;
      calls.length = 0;
      await press();
      const label = `${active} ${before}`;
      assert.equal(cards, 0, label);
      assert.equal(calls.length, 1, label);
      assert.equal(calls[0].includes("-T"), false, label);
      assert.match(f.read("dev.md"), /^- \[x\]/, label);
    }
  }
});

test("zero reports the Pomodoro it joined, in the walk's notice when one is running", async () => {
  for (const walking of [false, true]) {
    const f = fixture();
    let notice;
    if (walking) {
      f.plugin.getReviewWalkApi = () => ({
        capture: () => ({ seq: 1 }), continue: async (_from, outcome) => { notice = outcome.notice; },
      });
    }
    f.plugin.openTookCaptureBeforeClose = async (input) => ({ ...accepted(input), answer: "0" });
    f.plugin.settleTookCaptureAfterClose = async () => ({ status: "joined", joined: { name: "PLAN", window: "1025-1050" } });
    notices.length = 0;
    await f.press();
    assert.equal(walking ? notice : notices[0], "Done · joined PLAN · no new session");
    assert.equal(notices.length, walking ? 0 : 1);
  }
});

test("changing the selected occurrence or the target while the card is open cannot close either task", async () => {
  for (const moved of [true, false]) {
    const f = fixture();
    const calls = bridge(f, { open: async ({ offer }) => {
      await offer;
      if (moved) f.editor.setCursor(7, 7);
      else await f.vault.modify({ path: "dev.md" }, TASK.replace("report", "another report"));
      return { answer: "1" };
    } });
    assert.deepEqual(await f.press(), { resolved: true, changed: false });
    assert.equal(calls.length, 1);
    assert.match(f.read("dev.md"), /^- \[ \]/);
    assert.equal(f.editor.getValue(), LEDGER);
  }
});

test("failed recording strikes just the unmodified handed bullet after successors, never a changed or duplicate link", async () => {
  for (const change of ["none", "changed", "duplicate"]) {
    const f = fixture();
    const calls = bridge(f);
    const withPick = LEDGER.replace(PLACEHOLDER, PLACEHOLDER + "  - [[next#^pick]]\n");
    const planned = change === "changed" ? withPick.replace("read]]", "read|new label]]") :
      change === "duplicate" ? withPick + SELECTED : withPick;
    f.plugin.planAndApplySuccessorsNow = async () => {
      f.editor.setValue(planned);
      return { unblocked: [] };
    };
    let failure;
    f.plugin.presentTookCaptureResult = (result) => { failure = result; };
    assert.equal((await f.press()).changed, true);
    assert.equal(calls.length, change === "duplicate" ? 2 : 3);
    assert.equal(failure.status, "failed");
    assert.equal(failure.manual, "x=1");
    assert.equal(f.read(DAILY), change === "none" ? planned.replace("[[dev#^read]]", "~~[[dev#^read]]~~") : planned);
    assert.equal(f.editor.getValue(), f.read(DAILY));
    assert.match(f.read("dev.md"), /^- \[x\].*\[closed_at:: 2026-12-16T14:53\]/);
  }
});

test("exempt retirement only for today's handed identity in either the editor or the vault", async () => {
  const day = LEDGER.replace("[[dev", "![[dev").replace("[[job", "![[job");
  for (const active of [DAILY, "note.md"]) {
    const f = fixture({ day, active, extra: { "note.md": day } });
    await f.plugin.finalizeClosedTasks([
      { path: "dev.md", blockId: "read" }, { path: "job.md", blockId: "other" },
    ], { editor: f.editor, activePath: active, tookDayPath: DAILY, tookRetirementIdentity: { path: "dev.md", blockId: "read" } });
    const read = (name) => name === active ? f.editor.getValue() : f.read(name);
    assert.equal(read(DAILY), day.replace("![[job#^other]]", "~~[[job#^other]]~~"));
    assert.equal(read("note.md"), read(DAILY).replace("![[dev#^read]]", "~~[[dev#^read]]~~"));
  }
});

test("the walk receives the root result and pin once before any offered gap", async () => {
  for (const cancel of [true, false]) {
    const f = fixture();
    const events = [];
    const jump = { path: "job.md", blockId: "other" };
    const origin = { seq: 1 };
    f.plugin.getReviewWalkApi = () => ({
      capture: () => { events.push("capture"); return origin; },
      continue: async (from, outcome) => {
        events.push([from, outcome]);
        await flushAsyncActions();
        events.push("continued");
      },
    });
    f.plugin.openTookCaptureBeforeClose = async (input) =>
      cancel ? { status: "cancelled" } : accepted(input);
    f.plugin.finalizeClosedTasks = async (_, context) => {
      context.successorJumpBox.jump = jump;
      return { successorNotice: "picked", successors: { resolved: ["job"] } };
    };
    f.plugin.settleTookCaptureAfterClose = async () => ({
      status: "recorded", window: "14:50–14:55", gap_note: { offer: { id: 2 } },
    });
    f.plugin.landSuccessorJump = async () => events.push("self-land");
    f.api.gapNotes = { open: async () => events.push("gap") };
    await f.press(true);
    assert.deepEqual(events, cancel ? ["capture", [origin, null], "continued"] : [
      "capture", [origin, { kind: "complete", follow: jump, excludeRefs: ["job"], notice: "picked\nTook 14:50–14:55 recorded" }],
      "continued", "gap",
    ]);
  }
});

test("a cancelled target is resolved and never closes its open parent", async () => {
  const f = fixture({ task: TASK.replace("[ ]", "[-]") });
  let parents = 0;
  f.plugin.completeActivePomodoroTask = async () => { parents += 1; };
  assert.deepEqual(await f.press(), { resolved: true, changed: false });
  assert.equal(parents, 0);
  assert.equal(f.editor.getValue(), LEDGER);
});

test("a live task in a second pane is saved only after answering and keeps unsaved edits", async () => {
  const f = fixture();
  const editor = buffer(TASK.replace("report", "edited report"), 0);
  const saves = [];
  const taskView = {
    file: { path: "dev.md" }, editor, save: async () => {
      saves.push(editor.getValue());
      await f.vault.modify(taskView.file, editor.getValue());
    },
  };
  f.plugin.app.workspace.getLeavesOfType = () => [{ view: f.view }, { view: taskView }];
  const calls = bridge(f, { open: async ({ offer }) => {
    await offer;
    assert.deepEqual(saves, []);
    assert.equal(f.read("dev.md"), TASK);
    return { answer: "1" };
  } });
  assert.equal((await f.press()).changed, true);
  assert.deepEqual(saves, [editor.getValue()]);
  assert.equal(f.read("dev.md"), editor.getValue());
  assert.match(editor.getValue(), /^- \[x\].*edited report/);
  assert.equal(calls.length, 3);
});
