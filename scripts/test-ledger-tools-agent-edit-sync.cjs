// The early sync: which saved edits start `bob vault-sync`, and when
// (docs/agent-task-changes.md#early-sync). One fake clock runs both the edits
// and the plugin, and every sync is a scripted `execFile`.
const assert = require("node:assert/strict");
const test = require("node:test");
const { LedgerToolsPlugin, notices, platform, h } = require("./agent-plan-harness.cjs");

const NOTE = "garden.md";
const FERN = "- [ ] #task Water the ferns #agent ^ferns";
const RUNNING = "- [/] #task Prune the roses [[agents/2026/run-1|🤖 run-1]] ^roses";
const RETURNED = "- [/] #task Plant the bulbs [[agents/2026/run-2|🤖 run-2]] ^bulbs";
const BOUND = "- [/] #task Paint the shed [[agents/2026/run-3|🤖 run-3]] ^shed";
const PLAIN = "- [ ] #task Buy seeds ^seeds";
const note = (...lines) => ["# Garden", "", ...lines, ""].join("\n");
const run = (state, origin = "dispatch") => ({ agent: "a", run: "r", bead: "b", evidence: 0, state, origin });
const AGENTS = { "run-1": run("running"), "run-2": run("review"), "run-3": run("running", "manual") };
const settle = () => new Promise((resolve) => setImmediate(resolve));

// A vault of `files`, whose saves reach the plugin as Obsidian's index sends
// them, and a clock that only `wait` moves.
function garden(files, { stored = {}, desktop = true, agents = AGENTS } = {}) {
  const events = {};
  const on = (event, run) => { (events[event] ||= []).push(run); return event; };
  const emit = (event, ...args) => (events[event] || []).forEach((run) => run(...args));
  const notes = new Map(Object.entries(files));
  const syncs = [];
  const timers = new Map();
  const cleanups = [];
  let layoutReady;
  let now = 1000;
  let lastTimer = 0;
  const editors = [];
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  Object.assign(plugin, {
    app: {
      metadataCache: {
        on,
        getFirstLinkpathDest: (link) => (agents[link.split("/").pop()] ? { path: `${link}.md` } : null),
        getFileCache: ({ path }) => {
          const agent = agents[path.replace(/^.*\/|\.md$/g, "")];
          if (agent) return { frontmatter: agent };
          const text = notes.get(path);
          return {
            tags: Array.from(text.matchAll(/#[a-z]+/g), ([tag]) => ({ tag })),
            links: Array.from(text.matchAll(/\[\[([^|\]]+)/g), ([, link]) => ({ link })),
          };
        },
      },
      vault: {
        on,
        adapter: { basePath: "/scratch/vault" },
        getMarkdownFiles: () => Array.from(notes.keys(), (path) => ({ path })),
        cachedRead: async ({ path }) => notes.get(path),
      },
      workspace: { onLayoutReady: (run) => { layoutReady = run; }, getLeavesOfType: () => editors },
    },
    registerEvent: () => {},
    register: (cleanup) => cleanups.push(cleanup),
    loadData: async () => stored,
    saveData: async (data) => { stored = data; },
    agentWalkFolder: () => "agents",
    agentMachines: () => null,
    apiStatsBobPath: () => ({ path: "/opt/bob", source: "config" }),
    agentEditSyncClock: {
      now: () => now,
      set: (run, ms) => { timers.set(++lastTimer, { run, at: now + ms }); return lastTimer; },
      clear: (handle) => timers.delete(handle),
    },
    agentEditSyncExecFile: (file, args, options, done) => {
      const sync = { at: now, file, args, vault: options.env.BOB_DIR };
      sync.end = async (error = null) => { sync.ended = now; done(error, "", error ? "busy" : ""); await settle(); };
      syncs.push(sync);
      return {};
    },
  });
  platform.isDesktopApp = desktop;
  plugin.setupAgentEditSync();
  const garden = {
    plugin, syncs, emit, editors, timers,
    get now() { return now; },
    get stored() { return stored; },
    start: async () => { if (layoutReady) layoutReady(); await settle(); },
    save: (text, path = NOTE) => { notes.set(path, text); emit("changed", { path }, text); },
    unload: () => cleanups.forEach((cleanup) => cleanup()),
    // Time passes, second by second, and each sync ends within the second it
    // started in unless `hold` keeps it going.
    wait: async (seconds, { hold = false } = {}) => {
      for (const end = now + seconds * 1000; now < end;) {
        now += 1000;
        for (const [handle, timer] of timers) {
          if (timer.at <= now) { timers.delete(handle); timer.run(); }
        }
        if (!hold) for (const sync of syncs) if (sync.ended === undefined) await sync.end();
      }
    },
  };
  return garden;
}

async function started(files, options) {
  const vault = garden(files, options);
  await vault.start();
  return vault;
}

test.afterEach(() => { platform.isDesktopApp = true; notices.length = 0; });

test("AES1: typing for a minute gives one sync, five seconds after the last save", async () => {
  const vault = await started({ [NOTE]: note(FERN, PLAIN) });
  for (let second = 0; second < 60; second += 2) {
    vault.save(note(FERN, `\t- Mind the ${"fronds ".repeat(second)}`, PLAIN));
    await vault.wait(2);
  }
  const lastSave = vault.now - 2000;
  assert.equal(vault.syncs.length, 0, "nothing runs while Bryan types");
  await vault.wait(120);
  assert.deepEqual(vault.syncs.map(({ at, file, args, vault: dir }) => ({ at, file, args, dir })), [
    { at: lastSave + 5000, file: "/opt/bob", args: ["vault-sync", "-q"], dir: "/scratch/vault" },
  ]);
});

test("AES2: an edit of any other task gives none, in a note with agent tasks too", async () => {
  const vault = await started({ [NOTE]: note(FERN, RUNNING, RETURNED, BOUND, PLAIN), "shop.md": note(PLAIN) });
  const others = [
    note(FERN, RUNNING, RETURNED, BOUND, PLAIN + "\n\t- From the corner shop"),
    note("Words about #agent and [[agents/2026/run-1]] outside of a task", FERN, RUNNING, RETURNED, BOUND, PLAIN),
    note(FERN, RUNNING, RETURNED + "\n\t- Its agent has returned", BOUND, PLAIN),
    note(FERN, RUNNING, RETURNED, BOUND + "\n\t- Nobody sends this to a hand-bound agent", PLAIN),
    note(FERN, RUNNING, RETURNED, BOUND, "- [x] #task Ask an agent #agent ^closed", PLAIN),
    note(PLAIN, "", RUNNING, "", FERN, RETURNED, BOUND),
  ];
  for (const text of others) {
    vault.save(text);
    vault.save(note("- [ ] #task Buy seeds and soil ^seeds"), "shop.md");
    await vault.wait(20);
  }
  assert.equal(vault.syncs.length, 0);
});

test("AES3: any line of the task's block counts, and so do tagging, untagging and ticking off", async () => {
  const requirement = "\t- [ ] **REQ:** Use rain water";
  const fence = ["\t```sase", "\tmodel: opus", "\t```"].join("\n");
  const steps = {
    "a new tag": [note(PLAIN), note(`${PLAIN.replace(" ^", " #agent ^")}`)],
    "a tag taken back": [note(FERN), note(FERN.replace(" #agent", ""))],
    "a new task with a tag": [note(PLAIN), note(PLAIN, FERN)],
    "a deleted task": [note(FERN, PLAIN), note(PLAIN)],
    "a requirement": [note(FERN, requirement), note(FERN, requirement.replace("rain", "tap"))],
    "a nested line": [note(FERN, requirement, "\t\t- cold"), note(FERN, requirement, "\t\t- lukewarm")],
    "the sase block": [note(FERN, fence), note(FERN, fence.replace("opus", "sonnet"))],
    "a subtask": [note(FERN, "\t- [ ] #task Fill the can"), note(FERN, "\t- [x] #task Fill the can")],
    "a running agent's task": [note(RUNNING), note(RUNNING, "\t- Only the red ones")],
    "a running agent's task ticked off": [note(RUNNING), note(RUNNING.replace("[/]", "[x]"))],
    "a tagged task canceled": [note(FERN), note(FERN.replace("[ ]", "[-]"))],
  };
  for (const [name, [before, after]] of Object.entries(steps)) {
    const vault = await started({ [NOTE]: before });
    vault.save(after);
    await vault.wait(30);
    assert.equal(vault.syncs.length, 1, name);
  }
});

test("AES4: every unfinished state is live, and a finished one is not", async () => {
  const states = { claimed: 1, queued: 1, held: 1, running: 1, needs_you: 1, review: 0, review_thin: 0, failed: 0, dropped: 0 };
  for (const [state, expected] of Object.entries(states)) {
    const vault = await started({ [NOTE]: note(RUNNING) }, { agents: { "run-1": run(state) } });
    vault.save(note(RUNNING, "\t- More"));
    await vault.wait(30);
    assert.equal(vault.syncs.length, expected, state);
  }
});

test("AES5: never two syncs at once, and at most one every ten seconds", async () => {
  const vault = await started({ [NOTE]: note(FERN) });
  vault.save(note(FERN, "\t- one"));
  await vault.wait(5, { hold: true });
  assert.equal(vault.syncs.length, 1);
  vault.save(note(FERN, "\t- two"));
  await vault.wait(40, { hold: true });
  assert.equal(vault.syncs.length, 1, "the second waits for the first");
  await vault.syncs[0].end();
  await vault.wait(1);
  assert.equal(vault.syncs.length, 2, "and follows it");

  // An edit every six seconds is quiet for long enough each time.
  const from = vault.syncs.length;
  for (let index = 0; index < 20; index += 1) {
    vault.save(note(FERN, `\t- edit ${index}`));
    await vault.wait(6);
  }
  await vault.wait(20);
  const starts = vault.syncs.slice(from - 1).map(({ at }) => at);
  starts.slice(1).forEach((at, index) => assert.ok(at - starts[index] >= 10000, `${at - starts[index]} ms apart`));
  assert.ok(starts.length > 5, "but it does not wait for the last edit of all");
});

test("AES6: a busy, failed or missing bob stays quiet and is not retried", async () => {
  const vault = await started({ [NOTE]: note(FERN) });
  const errors = [Object.assign(new Error("busy"), { code: 1 }), Object.assign(new Error("gone"), { code: "ENOENT" }), Object.assign(new Error("slow"), { killed: true })];
  for (const [index, error] of errors.entries()) {
    vault.save(note(FERN, `\t- edit ${index}`));
    await vault.wait(5, { hold: true });
    assert.equal(vault.syncs.length, index + 1);
    await vault.syncs[index].end(error);
    await vault.wait(60);
    assert.equal(vault.syncs.length, index + 1, "the regular sync covers it");
  }
  assert.deepEqual(notices, []);
});

test("AES7: the setting is on by default, is stored, and stops a sync that is due", async () => {
  const vault = await started({ [NOTE]: note(FERN) }, { stored: { notebookChips: false } });
  vault.save(note(FERN, "\t- one"));
  await vault.wait(3);
  await vault.plugin.saveAgentEditSyncSetting(false);
  await vault.wait(30);
  vault.save(note(FERN, "\t- two"));
  await vault.wait(30);
  assert.equal(vault.syncs.length, 0);
  assert.deepEqual(vault.stored, { notebookChips: false, syncAgentTaskEdits: false });
  await vault.plugin.saveAgentEditSyncSetting(true);
  vault.save(note(FERN, "\t- three"));
  await vault.wait(30);
  assert.equal(vault.syncs.length, 1);

  const off = await started({ [NOTE]: note(FERN) }, { stored: { syncAgentTaskEdits: false } });
  off.save(note(FERN, "\t- one"));
  await off.wait(30);
  assert.equal(off.syncs.length, 0, "it stays off after a restart");
});

test("AES8: phones and tablets do nothing", async () => {
  const vault = await started({ [NOTE]: note(FERN) }, { desktop: false });
  vault.save(note(FERN, "\t- one"));
  await vault.wait(30);
  assert.equal(vault.syncs.length, 0);
  assert.equal(vault.plugin.agentEditSync, undefined);
});

test("AES9: what Obsidian indexes while it starts is not an edit", async () => {
  const vault = garden({ [NOTE]: note(FERN) });
  vault.save(note(FERN, "\t- written by another machine"));
  await vault.start();
  await vault.wait(30);
  assert.equal(vault.syncs.length, 0);
  vault.save(note(FERN, "\t- written by Bryan"));
  await vault.wait(30);
  assert.equal(vault.syncs.length, 1);
});

test("AES10: an edit that is still unsaved puts the sync off", async () => {
  const vault = await started({ [NOTE]: note(FERN, PLAIN) });
  let shown = note(FERN, "\t- one", PLAIN);
  vault.editors.push({ view: { file: { path: NOTE }, editor: { getValue: () => shown } } });
  vault.save(shown);
  await vault.wait(4);
  shown = note(FERN, "\t- one more", PLAIN);
  await vault.wait(4);
  assert.equal(vault.syncs.length, 0);
  vault.save(shown);
  shown = note(FERN, "\t- one more", PLAIN, "Another line, not of this task");
  await vault.wait(5);
  assert.equal(vault.syncs.length, 1, "typing elsewhere in the note does not");
});

test("AES11: archives and sync's own copies do not count, and a moved note keeps its tasks", async () => {
  const vault = await started({ [NOTE]: note(FERN, PLAIN) });
  vault.save(note(FERN), "done/2026/garden_done.md");
  vault.save(note(FERN), "_conflicts/garden-1.md");
  vault.emit("rename", { path: "yard.md" }, NOTE);
  vault.save(note(FERN, PLAIN, PLAIN), "yard.md");
  await vault.wait(30);
  assert.equal(vault.syncs.length, 0);
  vault.save(note(FERN, "\t- one"), "yard.md");
  await vault.wait(30);
  assert.equal(vault.syncs.length, 1);
});

test("AES12: unloading the plugin drops a sync that is due and lets a running one end", async () => {
  const vault = await started({ [NOTE]: note(FERN) });
  vault.save(note(FERN, "\t- one"));
  await vault.wait(5, { hold: true });
  vault.save(note(FERN, "\t- two"));
  vault.unload();
  await vault.syncs[0].end();
  vault.save(note(FERN, "\t- three"));
  await vault.wait(30);
  assert.equal(vault.syncs.length, 1);
  assert.equal(vault.timers.size, 0);
});

test("AES13: a note without agents is not parsed", () => {
  assert.deepEqual(h.agentEditSyncTasks(note(PLAIN), "agents"), []);
  const [task] = h.agentEditSyncTasks(note(RUNNING, "", "\t- One  ", "", PLAIN), "agents");
  assert.deepEqual(task, { armed: false, links: ["agents/2026/run-1"], text: `${RUNNING}\n\t- One` });
});
