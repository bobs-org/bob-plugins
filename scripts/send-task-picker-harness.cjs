// The Send task to… picker over the scratch vault in
// fixtures/send-task/vault.json: `scene` is the vault and the plugin, `drive`
// is the picker as keys, typed text, and what it shows. The section rows are
// bob's recorded answers. `bob task merge` is faked, with its real field names
// and hashes.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const path = require("node:path");
const {
  NavigationHotkeysPlugin, TransactionEditor, helpers, notices,
} = require("./navigation-hotkeys-harness.cjs");
const { pressKey } = require("./modal-harness.cjs");
const vault = require("./fixtures/send-task/vault.json");
const bob = require("./fixtures/send-task/bob.json");

const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const settle = async () => {
  for (let turn = 0; turn < 12; turn += 1) await new Promise(setImmediate);
};
const textOf = (el) => (el.textContent || "") + el.children.map(textOf).join("");
const byClass = (el, name) => [
  ...(el.classes.includes(name) ? [el] : []),
  ...el.children.flatMap((child) => byClass(child, name)),
];

function frontmatterOf(text) {
  if (!text.startsWith("---\n")) return null;
  return Object.fromEntries(text.slice(4, text.indexOf("\n---", 4)).split("\n")
    .map((line) => /^([a-z_]+):\s*(.*)$/.exec(line)).filter(Boolean)
    .map((match) => [match[1], match[2].replace(/^"|"$/g, "")]));
}

const BULLET = "- Try the noodle place";

// What filing `^noodle` does to dev.md and travel.md.
const FILED = Object.freeze({
  "travel.md": vault["travel.md"].replace("## Ideas\n", `## Ideas\n\n${BULLET}\n`),
  "dev.md": vault["dev.md"].replace(
    "- [ ] #task Try the noodle place ^noodle", "- [-] #task Try the noodle place ^noodle"),
});
const FILED_HERE = Object.freeze({
  "dev.md": `${FILED["dev.md"]}\n## Ideas\n\n${BULLET}\n`,
});
// What merging it into `^beds` does.
const REQUIREMENT = "\t- [ ] Try the noodle place";
const MERGED = Object.freeze({
  "garden.md": vault["garden.md"].replace("\t- Sun from noon\n", `\t- Sun from noon\n${REQUIREMENT}\n`),
  "dev.md": FILED["dev.md"],
});

function scene(options = {}) {
  notices.length = 0;
  const disk = new Map(Object.entries(vault));
  const sourcePath = options.sourcePath || "dev.md";
  const calls = [];
  const views = new Map();
  const listeners = new Set();
  const file = (name) => ({ path: name, basename: path.basename(name, ".md"), extension: "md" });
  const files = new Map(Object.keys(vault).map((name) => [name, file(name)]));
  // What Obsidian does when a note changes on disk, here or from outside.
  const change = (name, text) => {
    if (disk.get(name) === text) return;
    disk.set(name, text);
    listeners.forEach((listener) => {
      if (listener.event === "modify") listener.run(files.get(name));
    });
  };
  const viewOf = (name) => {
    if (!views.has(name)) {
      const editor = new TransactionEditor(disk.get(name), { line: 0, ch: 0 });
      views.set(name, {
        file: files.get(name),
        editor,
        save: async () => {
          calls.push(["save", name]);
          change(name, editor.getValue());
        },
      });
    }
    return views.get(name);
  };
  let active = viewOf(sourcePath);
  const lineAt = active.editor.getValue().split("\n")
    .findIndex((line) => line.includes(options.task || "^noodle"));
  active.editor.cursor = { line: lineAt, ch: 0 };

  const writes = options.writes || FILED;
  const lineIn = (name, text) => writes[name].split("\n").indexOf(text) + 1;
  const report = (dryRun) => {
    const [place, text] = writes["garden.md"] ? ["garden.md", REQUIREMENT]
      : [writes["travel.md"] ? "travel.md" : "dev.md", BULLET];
    const paths = Object.keys(writes);
    return {
      dry_run: dryRun,
      merges: [{
        outcome: "merged",
        source: { block_id: "noodle", path: "dev.md", title: "Try the noodle place" },
        landing: { path: place, line: lineIn(place, text), text },
        retired: { path: "dev.md", line: lineAt + 1 },
        consequences: [],
      }],
      summary: `${dryRun ? "Merge" : "Merged"} 1 task into travel › Ideas`,
      warnings: [],
      planned_paths: paths,
      write_images: paths.map((name) => ({
        path: name, before_sha256: sha(disk.get(name)), after_sha256: sha(writes[name]),
      })),
      applied_paths: dryRun ? [] : paths,
      ...(options.report || {}),
    };
  };
  const taskMerge = {
    version: 1,
    capability: async () => options.capability || { ok: true },
    places: async (request) => {
      calls.push(["places", request.note, request.text]);
      if (options.places) return options.places(request);
      const note = request.note.replace(/\.md$/, "");
      const [task, drawer] = request.text.split(/#(.*)/s);
      const reply = request.place === "section" ? (bob.sections[note] || {})[request.text]
        : drawer === undefined ? bob.tasks[note] : (bob.drawers[`${note}:${task}`] || {})[drawer];
      assert.ok(reply, `needs a recorded reply for the ${request.place} ${request.note} ${request.text}`);
      return { ok: true, report: reply };
    },
    preview: async (sources, into) => {
      calls.push(["preview", sources, into]);
      return options.preview ? options.preview(report(true)) : { ok: true, report: report(true) };
    },
    apply: async (sources, into) => {
      calls.push(["apply", sources, into]);
      if (options.apply) return options.apply(report(false), disk);
      const live = report(false);
      for (const [name, text] of Object.entries(writes)) {
        disk.set(name, text);
        // Obsidian reads an open note again a little after bob wrote it.
        setTimeout(() => {
          if (views.has(name)) views.get(name).editor.content = text;
        }, options.reloadMs || 0);
      }
      return { ok: true, report: live };
    },
  };
  const api = {
    taskMerge,
    taskDemote: options.demote && {
      version: 1,
      preview: async (source, into) => {
        calls.push(["checkDemote", source, into]);
        const plan = options.demote;
        if (options.checkDemote) return options.checkDemote(plan);
        return plan.ok ? { ok: true, report: plan } : { ok: false, ...plan.error };
      },
      apply: async (source, into) => {
        calls.push(["applyDemote", source, into]);
        if (options.applyDemote) return options.applyDemote(options.demote);
        const plan = options.demote;
        for (const [name, text] of Object.entries(options.demoted)) {
          disk.set(name, text);
          if (views.has(name)) views.get(name).editor.content = text;
        }
        return { ok: true, report: { ...plan, dry_run: false, applied_paths: plan.planned_paths } };
      },
    },
    agentStops: { version: 1, forTasks: (tasks) => (options.agents || []).filter(
      (agent) => tasks.some((task) => task.text.includes(agent.task))) },
  };
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    plugins: { plugins: options.noLedgerTools ? {} : { "bob-ledger-tools": { api } } },
    metadataCache: { getFileCache: (entry) => ({ frontmatter: frontmatterOf(vault[entry.path]) }) },
    vault: {
      on: (event, run) => {
        const listener = { event, run };
        listeners.add(listener);
        return listener;
      },
      offref: (listener) => listeners.delete(listener),
      getMarkdownFiles: () => [...files.values()],
      getAbstractFileByPath: (name) => files.get(name) || null,
      cachedRead: async (entry) => disk.get(entry.path),
      process: async (entry, edit) => change(entry.path, edit(disk.get(entry.path))),
      adapter: {
        exists: async (name) => disk.has(name),
        readBinary: async (name) => Buffer.from(disk.get(name), "utf8"),
      },
    },
    workspace: {
      getActiveViewOfType: () => active,
      getLeavesOfType: () => [...views.values()].map((view) => ({ view })),
      iterateAllLeaves: (visit) => views.forEach((view) => visit({ view })),
    },
  };
  plugin.openMarkdownFileWithLeafReuse = async (entry) => {
    active = viewOf(entry.path);
    return true;
  };
  // What onload sets up.
  plugin.filePositions = new Map();
  plugin.vimJumpHistory = helpers.createVimJumpHistory();
  plugin.vimJumpHistoryChain = Promise.resolve();
  plugin.vimJumpOperationToken = 0;
  const moves = [];
  plugin.commitTaskMoveSession = async (_session, entry) => moves.push(entry.file.path);

  return {
    calls,
    change,
    disk,
    listeners,
    moves,
    plugin,
    editor: active.editor,
    views,
    ran: (name) => calls.filter((call) => call[0] === name),
    activePath: () => active.file.path,
    leaveFor: (name) => { active = viewOf(name); },
    cursorLine: () => active.editor.getLine(active.editor.getCursor().line),
    async open(count = 0) {
      const { editor } = active;
      assert.equal(plugin.openTaskMoveDestinationPicker(editor, active, {
        countExplicit: count > 0, additionalTaskCount: count,
      }), true);
      await settle();
      const picker = plugin.activeTaskMoveDestinationPicker;
      assert.ok(picker, "the picker opened");
      return drive(picker);
    },
  };
}

// The strip under the rows, a line of it at a time.
const stripLines = (el) => el.children.flatMap((child) =>
  (child.classes.some((name) => /-(place|effects)$/.test(name)) && child.children.length > 0
    ? child.children.map(textOf)
    : [textOf(child)]));

// The picker as keys, typed text, and what it shows.
function drive(picker) {
  const input = picker.inputEl;
  return {
    picker,
    key: async (key, modifiers) => {
      const event = pressKey(picker, key, { target: input, ...modifiers });
      await settle();
      return event;
    },
    type: async (text) => {
      input.value = text;
      input.listeners.input({});
      await settle();
    },
    rows: () => byClass(picker.resultsEl, "bob-cnp-row").map((row) => [
      textOf(byClass(row, "bob-cnp-row-title")[0]),
      textOf(byClass(row, "bob-cnp-send-outcome")[0]),
    ].join(" · ")),
    selected: () => textOf(byClass(byClass(picker.resultsEl, "is-selected")[0], "bob-cnp-row-title")[0]),
    empty: () => byClass(picker.resultsEl, "bob-cnp-empty-text").map(textOf).join(""),
    chip: () => (picker.chipEl.classes.includes("is-hidden") ? "" : textOf(picker.chipEl)),
    strip: () => (picker.previewEl.classes.includes("is-hidden") ? [] : stripLines(picker.previewEl)),
    dimmed: () => picker.previewEl.classes.includes("is-stale"),
    status: () => (picker.statusEl.classes.includes("is-hidden") ? "" : textOf(picker.statusEl)),
    hints: () => picker.footerEl.children.map(textOf).join(" | "),
    groups: () => byClass(picker.resultsEl, "bob-cnp-send-group").map(textOf),
  };
}

module.exports = {
  BULLET, FILED, FILED_HERE, MERGED, REQUIREMENT, bob, byClass, helpers, notices, pressKey, scene, settle, stripLines,
  textOf, tick, vault,
};
