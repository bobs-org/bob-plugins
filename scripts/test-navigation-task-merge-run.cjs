// One `bob task merge` from a gesture (plan:202612/send_task_from_obsidian_1.md,
// bridge): the dry run, the merge, and an Undo of every file bob wrote. Bob is
// faked here. Its report has the real field names and real hashes.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const test = require("node:test");
const { NavigationHotkeysPlugin, helpers, notices } = require("./navigation-hotkeys-harness.cjs");

const sha = (text) => text === undefined
  ? null
  : createHash("sha256").update(text, "utf8").digest("hex");

const BEFORE = Object.freeze({
  "dev.md": "- [ ] #task Try the noodle place\n",
  "travel.md": "## Ideas\n",
  "2026/20261225.md": "- [ ] 1200-1230 [[dev#^noodle]]\n",
});
const AFTER = Object.freeze({
  "travel.md": "## Ideas\n\n- Try the noodle place\n",
  "2026/20261225.md": "- [ ] 1200-1230\n",
  "dev.md": "- [-] #task Try the noodle place\n",
});
const REQUEST = Object.freeze({
  sources: [{ key: "dev.md@0123abcd" }],
  into: { note: "travel.md", section: '"Ideas"' },
  picks: null,
});

// A vault in memory, and a bob that writes `writes` into it.
function scene(options = {}) {
  const disk = new Map(Object.entries({ ...BEFORE, ...options.disk }));
  const writes = options.writes || AFTER;
  const calls = [];
  const editors = [];
  const report = (dryRun, paths = Object.keys(writes)) => ({
    dry_run: dryRun,
    merges: [{ outcome: "merged" }],
    summary: `${dryRun ? "Merge" : "Merged"} 1 task into travel › Ideas`,
    planned_paths: paths,
    write_images: paths.map((path) => ({
      path, before_sha256: sha(disk.get(path)), after_sha256: sha(writes[path]),
    })),
    applied_paths: dryRun ? [] : paths,
  });
  const api = {
    version: 1,
    async preview(sources, into, extra) {
      calls.push(["preview", sources, into, extra.picks]);
      if (options.preview) return options.preview(report(true), disk);
      return { ok: true, report: report(true) };
    },
    async apply(sources, into, picks) {
      calls.push(["apply", sources, into, picks]);
      if (options.beforeApply) options.beforeApply(disk);
      const live = report(false);
      for (const [path, text] of Object.entries(writes)) disk.set(path, text);
      return options.apply ? options.apply(live, disk) : { ok: true, report: live };
    },
  };
  const fileAt = (path) => (disk.has(path) ? { path } : null);
  const app = {
    plugins: { plugins: { "bob-ledger-tools": { api: { taskMerge: options.api || api } } } },
    vault: {
      getAbstractFileByPath: fileAt,
      cachedRead: async (file) => disk.get(file.path),
      process: async (file, change) => disk.set(file.path, change(disk.get(file.path))),
      delete: async (file) => disk.delete(file.path),
      create: async (path, text) => disk.set(path, text),
      adapter: {
        exists: async (path) => disk.has(path),
        readBinary: async (path) => Buffer.from(disk.get(path), "utf8"),
      },
    },
    workspace: {
      iterateAllLeaves: (visit) => editors.forEach((view) => visit({ view })),
      getLeavesOfType: () => editors.map((view) => ({ view })),
    },
  };
  const open = (path, text, save) => editors.push({
    file: { path },
    editor: { getValue: () => text },
    save: save || (async () => { disk.set(path, text); }),
  });
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  plugin.app = app;
  plugin.getOpenMarkdownEditorForPath = () => null;
  return { app, calls, disk, open, plugin };
}

async function merge(world, accepts) {
  const check = await helpers.checkTaskMerge(world.app, REQUEST);
  assert.equal(check.ok, true, check.message);
  return helpers.runTaskMerge(world.app, REQUEST, check.report, accepts);
}

const operations = (world) => world.calls.map(([name]) => name);

test("a merge keeps every file bob wrote, and Undo puts them all back", async () => {
  const world = scene();
  const merged = await merge(world);
  assert.equal(merged.ok, true);
  assert.equal(merged.report.summary, "Merged 1 task into travel › Ideas");
  assert.deepEqual(world.calls, [
    ["preview", REQUEST.sources, REQUEST.into, null],
    ["apply", REQUEST.sources, REQUEST.into, null],
  ]);
  assert.deepEqual(merged.undo.restores.map((row) => row.path), Object.keys(AFTER));
  assert.equal(await world.plugin.restoreGuardedSnapshots(merged.undo.restores), true);
  assert.deepEqual(Object.fromEntries(world.disk), { ...BEFORE });
});

test("Undo restores nothing when one file changed since, and names it", async () => {
  const world = scene();
  const merged = await merge(world);
  world.disk.set("2026/20261225.md", "- [ ] 1200-1230 my own edit\n");
  const left = Object.fromEntries(world.disk);
  assert.equal(await world.plugin.restoreGuardedSnapshots(merged.undo.restores), false);
  assert.match(notices.at(-1), /changed since: 2026\/20261225\.md$/);
  assert.deepEqual(Object.fromEntries(world.disk), left);
});

test("Undo deletes a note that the merge created", async () => {
  const world = scene({ writes: { ...AFTER, "new.md": "# New\n" } });
  const merged = await merge(world);
  assert.equal(merged.undo.restores.at(-1).created, true);
  assert.equal(await world.plugin.restoreGuardedSnapshots(merged.undo.restores), true);
  assert.deepEqual(Object.fromEntries(world.disk), { ...BEFORE });
});

test("every open editor is saved before bob reads the vault", async () => {
  let seen = null;
  const world = scene({
    preview: async (report, disk) => {
      seen = disk.get("waiting.md");
      return { ok: true, report };
    },
  });
  world.open("waiting.md", "typed, not saved yet");
  assert.equal((await helpers.checkTaskMerge(world.app, REQUEST)).ok, true);
  assert.equal(seen, "typed, not saved yet");
});

test("a note that can't be saved, or two copies that differ, stop the merge", async () => {
  const unsaved = scene();
  unsaved.open("dev.md", "text", async () => { throw new Error("disk full"); });
  const refused = await helpers.checkTaskMerge(unsaved.app, REQUEST);
  assert.deepEqual([refused.ok, refused.code], [false, "save-failed"]);
  const doubled = scene();
  doubled.open("dev.md", "one");
  doubled.open("dev.md", "two");
  const conflict = await helpers.checkTaskMerge(doubled.app, REQUEST);
  assert.deepEqual([conflict.ok, conflict.code], [false, "editor-conflict"]);
  assert.deepEqual([...unsaved.calls, ...doubled.calls], []);
});

test("no Undo when the live run wrote a file the dry run did not list", async () => {
  const world = scene({
    preview: async (report) => ({
      ok: true,
      report: {
        ...report,
        planned_paths: ["travel.md", "dev.md"],
        write_images: report.write_images.filter((row) => !row.path.startsWith("2026/")),
      },
    }),
  });
  const merged = await merge(world);
  assert.equal(merged.ok, true);
  assert.equal(merged.undo.ok, false);
  helpers.showTaskMergeNotice(world.plugin, "Merged 1 task", merged.undo);
  assert.equal(
    notices.at(-1),
    "Merged 1 task\nNo Undo: bob also changed 2026/20261225.md, which its check did not list",
  );
});

test("no Undo when a file changed just before or just after bob wrote it", async () => {
  const early = scene({ beforeApply: (disk) => disk.set("dev.md", "synced from the Mac\n") });
  assert.deepEqual((await merge(early)).undo, {
    ok: false, reason: "dev.md changed during the merge",
  });
  const late = scene({
    apply: async (report, disk) => {
      disk.set("travel.md", "typed at once\n");
      return { ok: true, report };
    },
  });
  assert.deepEqual((await merge(late)).undo, {
    ok: false, reason: "travel.md changed during the merge",
  });
});

test("a note that changed after the check is checked again before the merge", async () => {
  const world = scene();
  const { report } = await helpers.checkTaskMerge(world.app, REQUEST);
  world.disk.set("travel.md", "## Ideas\n\n- From the phone\n");
  const seen = [];
  const merged = await helpers.runTaskMerge(world.app, REQUEST, report, (next) => {
    seen.push(next.summary);
    return true;
  });
  assert.equal(merged.ok, true);
  assert.deepEqual(operations(world), ["preview", "preview", "apply"]);
  assert.deepEqual(seen, ["Merge 1 task into travel › Ideas"]);
  assert.equal(await world.plugin.restoreGuardedSnapshots(merged.undo.restores), true);
  assert.equal(world.disk.get("travel.md"), "## Ideas\n\n- From the phone\n");
});

test("a new result that needs an answer, or notes that never settle, write nothing", async () => {
  const asks = scene();
  const { report } = await helpers.checkTaskMerge(asks.app, REQUEST);
  asks.disk.set("travel.md", "changed\n");
  const stopped = await helpers.runTaskMerge(asks.app, REQUEST, report, () => false);
  assert.deepEqual([stopped.ok, stopped.code], [false, "changed"]);
  assert.equal(stopped.report.write_images[0].before_sha256, sha("changed\n"));
  assert.deepEqual(operations(asks), ["preview", "preview"]);

  let edits = 0;
  const busy = scene({
    preview: async (next, disk) => {
      disk.set("travel.md", `edit ${edits += 1}\n`);
      return { ok: true, report: next };
    },
  });
  const never = await merge(busy);
  assert.deepEqual([never.ok, never.code], [false, "changed"]);
  assert.ok(!operations(busy).includes("apply"));
});

test("a refusal keeps bob's own message and writes nothing", async () => {
  const world = scene({
    preview: async () => ({ ok: false, code: "merge_source_closed", message: "“Try” is closed" }),
  });
  assert.deepEqual(await helpers.checkTaskMerge(world.app, REQUEST), {
    ok: false, code: "merge_source_closed", message: "“Try” is closed",
  });
  assert.deepEqual(Object.fromEntries(world.disk), { ...BEFORE });
});

test("a timeout says the result is unknown, not that the merge failed", async () => {
  const world = scene({
    apply: async () => ({ ok: false, code: "timeout", message: "bob task merge timed out after 20 s." }),
  });
  const merged = await merge(world);
  assert.equal(merged.ok, false);
  assert.equal(merged.message, helpers.TASK_MERGE_MESSAGES.timeout);
  assert.match(merged.message, /result is unknown/);
  assert.equal(merged.undo, undefined);
});

test("a run that failed after it wrote can still be undone", async () => {
  const commit = scene({
    apply: async (report) => ({ ok: false, code: "git_commit_failed", message: "no commit", report }),
  });
  const done = await merge(commit);
  assert.deepEqual([done.ok, done.message], [true, "no commit"]);
  assert.equal(done.undo.ok, true);

  const partial = scene({
    writes: { "travel.md": AFTER["travel.md"] },
    apply: async ({ summary, ...report }) => ({
      ok: false, code: "partial_write", message: "dev.md is locked", report,
    }),
  });
  const half = await merge(partial);
  assert.deepEqual([half.ok, half.code, half.message], [false, "partial_write", "dev.md is locked"]);
  assert.equal(await partial.plugin.restoreGuardedSnapshots(half.undo.restores), true);
  assert.deepEqual(Object.fromEntries(partial.disk), { ...BEFORE });
});

test("a missing or older Bob Ledger Tools asks for an update", async () => {
  const world = scene({ api: { version: 1 } });
  assert.equal(helpers.findTaskMergeApi(world.app), null);
  assert.equal((await helpers.checkTaskMerge(world.app, REQUEST)).code, "no-api");
  assert.equal(helpers.findTaskMergeApi({}), null);
});

// The keys are what `bob task merge` accepted for these lines.
test("a task without an ID is named by the stable key bob uses", () => {
  const note = [
    "- [ ] #task Try the noodle place ^noodle",
    "- [ ] #task Tidy the desk [created::2026-12-01]",
    "- [ ] #task Tidy the desk",
    "\t- [ ] Under the desk too",
    "Just text",
  ].join("\n");
  const source = (line) => helpers.taskMergeSourceAt("home/dev.md", note, line);
  assert.deepEqual(source(0), { path: "home/dev.md", blockId: "noodle" });
  assert.deepEqual(source(1), { path: "home/dev.md", key: "home/dev.md@7d6eef53" });
  assert.deepEqual(source(2), { path: "home/dev.md", key: "home/dev.md@7d6eef53~2" });
  assert.equal(source(3), null);
  assert.equal(source(4), null);
});
