// Which Obsidian gestures confirm a task for the day (bob-cli
// `docs/freshness.md` §2a), beyond the vectors shared with Bob: the links that
// only Obsidian can write, and the look-alikes that must confirm nothing.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  atLocalTime, closePomodoro, freshnessApi, openBlockIdPrompt, openNote, todayVault, toggleTodayLink,
} = require("./today-links-harness.cjs");
const blockIdPrompt = require("./block-id-prompt-harness.cjs");
const navigation = require("./navigation-hotkeys-harness.cjs");
const { themesWith } = require("./question-tasks-harness.cjs");
const review = require("./navigation-review-gestures-harness.cjs");

const DATE = "2026-11-25";
const TODAY = "2026/20261125.md";
const YESTERDAY = "2026/20261124.md";
const TOMORROW = "2026/20261126.md";
const NEXT = "- [*] #task Work [fresh:: 2026-11-20] [keeps:: 1] ^t";
const NEXT_D = "- [*] #task Work [fresh:: 2026-11-25] [keeps:: 1] ^t";
const WIP = NEXT.replace("[*]", "[/]");
const WIP_D = NEXT_D.replace("[*]", "[/]");

const at = (name, body) => test(name, (context) => atLocalTime(context.mock, DATE, "10:00", body));
const ledger = (...lines) => ["## Pomodoros", ...lines, ""].join("\n");
const RUNNING = "- [ ] (**0950-1020** [t:: 30m]) — BUILD";
const CLOSED = "- [x] (**0900-0930** [t:: 30m]) — BUILD";
const LATER = "- [ ] () — LATER";

at("Ctrl+Shift+Enter still links when ledger-tools predates keepLine", async () => {
  const vault = todayVault({
    notes: { "cash.md": NEXT, [TODAY]: ledger(RUNNING) },
    freshness: { keepLine: undefined },
  });
  await toggleTodayLink(vault, "cash.md");
  assert.equal(vault.store.get("cash.md"), NEXT);
  assert.match(vault.store.get(TODAY), /\[\[cash#\^t\]\]/);
});

// The picker source for the `[[cash#^^]]` or `((` typed on `line`.
function pickerSource(editor, path, line) {
  const text = editor.getLine(line);
  if (!text.includes("((")) {
    return {
      ...blockIdPrompt.sourceForTaskPicker(editor, path, line),
      trigger: "^^", destinationPath: "cash.md",
    };
  }
  const { replaceStart, replaceEnd, query } = blockIdPrompt.helpers.findTaskWikilinkToken(text, text.length);
  return {
    kind: "task-wikilink", trigger: "((", editor, sourcePath: path, line, query,
    startCh: replaceStart, endCh: replaceEnd, replaceStart, replaceEnd,
    raw: text.slice(replaceStart, replaceEnd),
  };
}

// That picker answered with ^t of cash.md.
async function pickLink(vault, path, line) {
  const { plugin, editor, save } = openBlockIdPrompt(vault, path, line);
  const source = pickerSource(editor, path, line);
  const task = {
    ...blockIdPrompt.helpers
      .collectTaskPickerItems(vault.store.get("cash.md"))
      .find(({ existingId }) => existingId === "t"),
    notePath: "cash.md",
    linkTarget: "cash",
  };
  const result = await plugin.selectTaskLinkTask(source, task);
  save();
  return result;
}

for (const trigger of ["[[cash#^^]]", "((t"]) {
  at(`${trigger} confirms a Next or WIP task only in today's open Pomodoros`, async () => {
    for (const [before, after] of [[NEXT, NEXT_D], [WIP, WIP_D]]) {
      for (const [day, expected] of [[TODAY, after], [YESTERDAY, before], [TOMORROW, before]]) {
        const vault = todayVault({ notes: { "cash.md": before, [day]: ledger(RUNNING, `\t- ${trigger}`) } });
        const result = await pickLink(vault, day, 2);
        assert.equal(result.completed, true, `${day} ${blockIdPrompt.lastNotice()}`);
        assert.equal(vault.store.get(day), ledger(RUNNING, "\t- [[cash#^t]]"), day);
        assert.equal(vault.store.get("cash.md"), expected, day);
        assert.equal(vault.writes.includes("cash.md"), expected !== before, day);
      }
    }
  });
}

at("a refused link and a link in prose confirm nothing", async () => {
  const held = NEXT.replace("#task", "#task #prj_is_blocked");
  const refused = todayVault({ notes: { "cash.md": held, [TODAY]: ledger(RUNNING, "\t- [[cash#^^]]") } });
  await pickLink(refused, TODAY, 2);
  assert.match(blockIdPrompt.lastNotice(), /no Pomodoro link was created$/);
  assert.equal(refused.store.get("cash.md"), held);

  const prose = todayVault({
    notes: { "cash.md": NEXT, [TODAY]: ledger(RUNNING, "\t- ask about [[cash#^^]]") },
  });
  await pickLink(prose, TODAY, 2);
  assert.equal(prose.store.get("cash.md"), NEXT, "prose");
  assert.match(prose.store.get(TODAY), /ask about \[\[cash#\^t\]\]/);
});

at("a target edited after the pick is neither linked nor confirmed", async () => {
  const vault = todayVault({ notes: { "cash.md": NEXT, [TODAY]: ledger(RUNNING, "\t- [[cash#^^]]") } });
  const { plugin, editor } = openBlockIdPrompt(vault, TODAY, 2);
  const source = pickerSource(editor, TODAY, 2);
  const [task] = blockIdPrompt.helpers.collectTaskPickerItems(NEXT);
  const edited = NEXT.replace("Work", "Rework");
  vault.store.set("cash.md", edited);
  await plugin.selectTaskLinkTask(source, task);
  assert.equal(vault.store.get("cash.md"), edited);
  assert.doesNotMatch(editor.getValue(), /\^t\]\]/);
});

at("Ctrl+Enter confirms only the bare links worked in today's Pomodoro", async () => {
  const closeWith = async (link, { day = TODAY, freshness } = {}) => {
    const vault = todayVault({
      notes: { "cash.md": WIP, [day]: ledger(RUNNING, `\t- ${link}`, LATER) },
      freshness,
    });
    await closePomodoro(vault, day, 1);
    assert.match(vault.store.get(day), /- \[x\] \(\*\*0950-/, `${link} closes`);
    return vault.store.get("cash.md");
  };
  assert.equal(await closeWith("[[cash#^t]]"), WIP_D);
  assert.equal(await closeWith("[[cash#^t]]#"), WIP, "deferred");
  assert.equal(await closeWith("ask about [[cash#^t]]"), WIP, "prose");
  assert.equal(await closeWith("~~[[cash#^t]]~~"), WIP, "struck");
  assert.equal(await closeWith("[[cash#^t]]", { freshness: { keepLine: undefined } }), WIP, "no keepLine");
  assert.equal(await closeWith("[[cash#^t]]", { day: YESTERDAY }), WIP, "another day's note");
});

// One Ctrl+Shift+M commit: `bullet` moves the bullet at that line, `entry` the
// whole Pomodoro at that line.
async function move(vault, { path = TODAY, bullet, entry }, row) {
  const plugin = new navigation.NavigationHotkeysPlugin();
  const { editor, save } = openNote(vault, path, (text) =>
    new navigation.TransactionEditor(text, { line: bullet ?? entry, ch: 0 }));
  const file = vault.files.get(path);
  const view = { editor, file };
  plugin.app = vault.app;
  plugin.getActiveMarkdownView = () => view;
  plugin.restoreTaskMoveSourceContext = () => {};
  const content = editor.getValue();
  const discovery = bullet === undefined
    ? navigation.helpers.discoverPomodoroEntryMoveTargets(content, entry)
    : navigation.helpers.discoverMovablePomodoroBulletTargets(content, bullet, 0);
  assert.equal(discovery.valid, true, discovery.error);
  const { entries, entry: sourceEntry } = discovery.context;
  const session = Object.freeze({
    sourceFile: file, sourcePath: path, sourceView: view, editor, sourceContent: content,
    cursor: Object.freeze({ line: bullet ?? entry, ch: 0 }), scroll: null, countExplicit: false,
    discovery, entries, sourceEntry,
  });
  const chosen = row.kind === "existing"
    ? { kind: "existing", entry: entries.find((item) => item.entryLine === row.line) }
    : row;
  const moved = bullet === undefined
    ? await plugin.commitPomodoroEntryMoveSession(session, chosen)
    : await plugin.commitPomodoroBulletMoveSession(session, chosen, { typePreviewState: "ready" });
  assert.equal(moved, true, navigation.notices.at(-1));
  save();
}

const HISTORY = [CLOSED, "\t- 🍅 [[cash#^t]]", "\t- a note", LATER, "\t- another"];

at("moving a link out of history into today's open Pomodoro confirms it", async () => {
  for (const [target, row] of [
    [{ bullet: 2 }, { kind: "existing", line: 4 }],
    [{ bullet: 2 }, { kind: "new", name: "FIX" }],
    [{ entry: 1 }, { kind: "existing", line: 4 }],
  ]) {
    for (const [before, after] of [[NEXT, NEXT_D], [WIP, WIP_D], ["- [*] #task Water [repeat:: every day] ^t", null]]) {
      const vault = todayVault({ notes: { "cash.md": before, [TODAY]: ledger(...HISTORY) } });
      await move(vault, target, row);
      assert.equal(vault.store.get("cash.md"), after || before, JSON.stringify([target, row]));
    }
  }
});

at("a move out of history that also sets a type writes both at once", async () => {
  const vault = todayVault({
    notes: { "cash.md": NEXT, [TODAY]: ledger(...HISTORY) },
    themes: themesWith({ "cash.md": { type: "[[area]]", task_type: "READ" } }, {}),
  });
  await move(vault, { bullet: 2 }, { kind: "new", name: "FIX" });
  assert.equal(
    vault.store.get("cash.md"),
    "- [*] #task Work [type:: FIX] [fresh:: 2026-11-25] [keeps:: 1] ^t",
  );
  assert.equal(vault.writes.filter((path) => path === "cash.md").length, 1);
});

at("moves that bring no link into Today confirm nothing", async () => {
  const open = [RUNNING, "\t- [[cash#^t]]", "\t- a note", LATER, "\t- another"];
  const struck = HISTORY.map((line) => line.replace("🍅 [[cash#^t]]", "~~[[cash#^t]]~~"));
  const toClosed = [CLOSED, "\t- 🍅 [[cash#^t]]", "\t- a note", CLOSED.replace("0900-0930", "0930-0945"), "\t- another"];
  for (const [name, day, target, row, path] of [
    ["open to open", open, { bullet: 2 }, { kind: "existing", line: 4 }],
    ["whole open entry", open, { entry: 1 }, { kind: "existing", line: 4 }],
    ["struck", struck, { bullet: 2 }, { kind: "existing", line: 4 }],
    ["history to history", toClosed, { bullet: 2 }, { kind: "existing", line: 4 }],
    ["rename", HISTORY, { entry: 1 }, { kind: "rename", name: "FIX" }],
    ["split", [RUNNING.replace("BUILD", "BUILD + FIX"), ...open.slice(1)], { bullet: 2 }, { kind: "split", name: "FIX" }],
    ["yesterday", HISTORY, { bullet: 2 }, { kind: "existing", line: 4 }, YESTERDAY],
    ["tomorrow", HISTORY, { bullet: 2 }, { kind: "existing", line: 4 }, TOMORROW],
  ]) {
    const vault = todayVault({
      notes: { "cash.md": NEXT, [path || TODAY]: ledger(...day) },
      themes: themesWith({}),
    });
    await move(vault, { path, ...target }, row);
    assert.equal(vault.store.get("cash.md"), NEXT, name);
  }
});

at("a move never stamps a daily note's own task, nor stamps without keepLine", async () => {
  const own = ledger(...HISTORY.map((line) => line.replace("cash#^t", "#^t")), "", "## Tasks", "", NEXT);
  const resident = todayVault({ notes: { [TODAY]: own } });
  await move(resident, { bullet: 2 }, { kind: "existing", line: 4 });
  assert.ok(resident.store.get(TODAY).includes(NEXT));

  const older = todayVault({
    notes: { "cash.md": NEXT, [TODAY]: ledger(...HISTORY) },
    freshness: { keepLine: undefined },
  });
  await move(older, { bullet: 2 }, { kind: "existing", line: 4 });
  assert.equal(older.store.get("cash.md"), NEXT);
});

at("snoozing Next and WIP tasks confirms them, one, several, or from the card", async () => {
  const notes = {
    "cash.md": `${NEXT}\n`,
    "jobs.md": "- [/] #task Call [fresh:: 2026-11-20] [keeps:: 2] [scheduled:: 2026-11-21] ^c\n",
    [TODAY]: ledger(RUNNING, LATER),
  };
  const vault = todayVault({ notes });
  const bip = new blockIdPrompt.Plugin();
  bip.app = vault.app;
  vault.app.plugins.plugins["block-id-prompt"] = {
    api: { snoozePlanning: blockIdPrompt.helpers.createSnoozePlanningApi(bip) },
  };
  vault.app.plugins.plugins["bob-ledger-tools"].api.snoozeFacts = {
    version: 1,
    dateText: () => DATE,
    nowMinutes: () => 600,
    zoneName: () => "UTC",
    planCounts: (day) => ({ count: (day.match(/💤/g) || []).length, cap: 5, identities: [] }),
  };
  const plugin = new navigation.NavigationHotkeysPlugin();
  plugin.app = vault.app;
  const io = {
    read: async (path) => vault.store.get(path) ?? null,
    isOpen: () => false,
    writeClosed: async (path, before, after) => {
      assert.equal(vault.store.get(path), before);
      vault.writes.push(path);
      vault.store.set(path, after);
      return after;
    },
  };
  const target = (path, block, status) => ({
    ok: true,
    kind: "definition",
    task: {
      path, route: path, block, blockId: block, target: path.replace(/\.md$/, ""), status, line: 1,
      is_task: true, is_event: false, blocked: false, contents: vault.store.get(path),
      link: `[[${path.replace(/\.md$/, "")}#^${block}]]`,
    },
    identity: { route: path, block },
    needsNaming: false,
    sourcePath: path,
  });
  const options = {
    action: "add", when: "1530", dailyPath: TODAY, dayText: DATE, io,
    clock: { date: DATE, now: "10:00", zone: "UTC", freshDateText: DATE },
  };
  // What the card forecasts comes from the same plan, and writes nothing.
  const forecasts = async () => {
    const cards = [
      await plugin.getSnoozeCardFacts(target("cash.md", "t", "*")),
      await plugin.getSnoozeBatchCardFacts({
        targets: [target("cash.md", "t", "*"), target("jobs.md", "c", "/")],
      }),
    ];
    return cards.map((facts) => facts.previewCounts("1530"));
  };
  const before = [...vault.store];
  for (const forecast of await forecasts()) assert.ok(forecast);
  assert.deepEqual([...vault.store], before);

  const single = await plugin.runSnoozeCommit(target("cash.md", "t", "*"), options);
  assert.equal(single.ok, true);
  assert.equal(vault.store.get("cash.md"), `${NEXT_D}\n`);

  const batch = await plugin.runSnoozeBatchCommit({
    ok: true,
    kind: "batch",
    targets: [target("cash.md", "t", "*"), target("jobs.md", "c", "/")],
    skipped: [],
  }, {
    ...options,
    when: "1600",
    taskContentsByPath: { "cash.md": vault.store.get("cash.md"), "jobs.md": vault.store.get("jobs.md") },
  });
  assert.equal(batch.ok, true);
  assert.equal(vault.store.get("cash.md"), `${NEXT_D}\n`, "already confirmed today");
  assert.equal(
    vault.store.get("jobs.md"),
    "- [/] #task Call [fresh:: 2026-11-25] [keeps:: 2] [scheduled:: 2026-11-21] ^c\n",
  );
  assert.equal(vault.writes.filter((path) => path === "cash.md").length, 1);
});

test("the freshness stand-in mirrors ledger-tools' own api", () => {
  const api = freshnessApi();
  assert.equal(api.keepLine(NEXT, DATE, { counted: false }), NEXT_D);
  assert.equal(api.stampLine(NEXT, DATE), NEXT_D.replace(" [keeps:: 1]", ""));
});

// The real review walk with the real Ctrl+Shift+Enter on top of it.
test("linking a landed Next, Pending or Review row advances the walk once", async (context) => {
  await atLocalTime(context.mock, review.DATE, "10:00", async () => {
    const day = `${review.DATE.slice(0, 4)}/${review.DATE.replaceAll("-", "")}.md`;
    for (const tier of ["next", "pending", "review"]) {
      const rows = ["one", "two"].map((id, index) => review.laneEntry({
        tier, line: index + 1, text: `Do ${id} [fresh:: 2026-09-01] ^${id}`,
        rank: index + 1, tierRank: index + 1, tierTotal: 2,
      }));
      const fixture = review.makePlugin({ rows, activePath: "walk.md", notes: { [day]: ledger(RUNNING) } });
      const { plugin: walk, editor } = fixture;
      const { app } = walk;
      app.internalPlugins = todayVault({ notes: {} }).app.internalPlugins;
      app.vault.read = app.vault.cachedRead;
      app.vault.modify = (file, text) => app.vault.process(file, () => text);
      Object.assign(app.plugins.plugins["bob-ledger-tools"].api.freshness, freshnessApi());
      app.plugins.plugins["bob-navigation-hotkeys"] = { api: walk.api };
      for (const file of app.vault.getMarkdownFiles()) {
        Object.setPrototypeOf(file, Object.getPrototypeOf(blockIdPrompt.createTFile(file.path)));
      }
      await review.land(fixture, "first");
      assert.equal(walk.reviewLanding.key, "walk.md:1");

      const plugin = new blockIdPrompt.Plugin();
      plugin.app = app;
      plugin.suppressEditorScans = () => {};
      plugin.promptPomodoroLinkTarget = async ({ model }) =>
        blockIdPrompt.helpers.defaultPomodoroLinkChoice(model);
      const advances = [];
      const advance = walk.api.reviewWalk.continue;
      plugin.app.plugins.plugins["bob-navigation-hotkeys"] = {
        api: { ...walk.api, reviewWalk: { ...walk.api.reviewWalk, continue: (...args) => {
          advances.push(args[1].kind);
          return advance(...args);
        } } },
      };
      await plugin.openPomodoroTaskLink(editor, blockIdPrompt.createMarkdownView(app.workspace.getActiveFile()));
      await review.flushAll(walk);

      const [first, second] = editor.getValue().split("\n");
      assert.match(first, new RegExp(`\\[fresh:: ${review.DATE}\\]`), tier);
      assert.match(second, /\[fresh:: 2026-09-01\]/, tier);
      assert.deepEqual(advances, ["link-today"], tier);
      assert.equal(walk.reviewLanding.key, "walk.md:2", tier);
    }
  });
});
