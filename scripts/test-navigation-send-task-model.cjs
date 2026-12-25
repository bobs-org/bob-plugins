// The Send task to… picker model (252-send-task-model.js). The notes come from
// fixtures/send-task/vault.json, the rows today's move picker showed from
// move-picker-baseline.json, and bob's own answers from bob.json (see
// record-send-task-fixtures.cjs).
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  NavigationHotkeysPlugin,
  TransactionEditor,
  helpers,
} = require("./navigation-hotkeys-harness.cjs");
const vault = require("./fixtures/send-task/vault.json");
const baseline = require("./fixtures/send-task/move-picker-baseline.json");
const bob = require("./fixtures/send-task/bob.json");

const FILES = Object.keys(vault).map((name) => ({
  path: name,
  basename: path.basename(name, ".md"),
  extension: "md",
}));

function frontmatterOf(file) {
  const text = vault[file.path];
  if (!text.startsWith("---\n")) return null;
  const data = {};
  for (const line of text.slice(4, text.indexOf("\n---", 4)).split("\n")) {
    const match = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (match) data[match[1]] = match[2].replace(/^"|"$/g, "");
  }
  return data;
}

// Open the real move picker on the first task of `sourcePath`.
async function openMovePicker(sourcePath) {
  const text = vault[sourcePath];
  const line = text.split("\n").findIndex((row) => row.includes("#task"));
  const editor = new TransactionEditor(text, { line, ch: 0 });
  const plugin = new NavigationHotkeysPlugin();
  const view = { editor, file: FILES.find((file) => file.path === sourcePath) };
  plugin.app = {
    metadataCache: { getFileCache: (file) => ({ frontmatter: frontmatterOf(file) }) },
    vault: {
      getMarkdownFiles: () => FILES,
      cachedRead: async (file) => vault[file.path],
    },
  };
  plugin.getActiveMarkdownView = () => view;
  plugin.openTaskMoveDestinationPicker(editor, view, {});
  for (let turn = 0; turn < 5 && !plugin.activeTaskMoveDestinationPicker; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.ok(plugin.activeTaskMoveDestinationPicker, `picker opens in ${sourcePath}`);
  return plugin.activeTaskMoveDestinationPicker;
}

async function screenFor(sourcePath) {
  const picker = await openMovePicker(sourcePath);
  const moves = picker.items;
  const notes = helpers.collectSendTaskNotes({
    files: FILES,
    sourcePath,
    moves,
    getFrontmatter: frontmatterOf,
  });
  return {
    picker,
    moves,
    notes,
    rows: (query) => helpers.buildSendTaskNoteRows({ moves, notes, query }),
  };
}

const groupPaths = (screen, id) => {
  const group = screen.groups.find((candidate) => candidate.id === id);
  return group ? group.rows.map((row) => row.path) : [];
};

function askBob(note, text) {
  const section = helpers.readSendTaskSection(text);
  const replies = new Map();
  const asked = [];
  const steps = [];
  let selector;
  while ((selector = helpers.nextSendTaskSectionRequest(section, replies)) !== null) {
    assert.ok(!asked.includes(selector), `${note}#${text} asks ${selector} once`);
    const reply = bob.sections[note][selector];
    assert.ok(reply, `${note}#${text} needs a recorded reply for ${selector}`);
    asked.push(selector);
    replies.set(selector, reply);
    steps.push(helpers.buildSendTaskSectionRows(section, replies));
  }
  return { asked, steps, ...steps[steps.length - 1] };
}

// `+` marks a heading that filing creates.
const titles = (screen) => screen.rows.map((row) => `${row.creates ? "+ " : ""}${row.title}`);

test("every prefix that found a move still finds the same one first", async () => {
  for (const [sourcePath, tops] of Object.entries(baseline.sources)) {
    const { picker, rows } = await screenFor(sourcePath);
    let matched = 0;
    for (const [query, top] of Object.entries(tops)) {
      const label = `${sourcePath}: ${JSON.stringify(query)}`;
      // The picker itself, so a change to its matching is caught here too.
      picker.inputEl = { value: query };
      const shown = picker.getFilteredItems();
      const today = shown.filter((row) => row.action === "move").map((row) => row.path);
      assert.deepEqual(today.length ? [today[0], today.length] : null, top, label);
      if (top) assert.equal(shown[0].entry.file.path, top[0], label);

      const screen = rows(query);
      assert.deepEqual(groupPaths(screen, "task"), today, label);
      if (top) {
        matched += 1;
        assert.equal(screen.rows[0].action, "move", label);
        assert.equal(screen.rows[0].path, top[0], label);
        assert.equal(screen.rows[0].entry.file.path, top[0], label);
      }
    }
    assert.ok(matched > 100, `${sourcePath} covers ${matched} matching prefixes`);
  }
});

test("reads the note, section, and task out of the box", () => {
  const read = (text, names) => {
    const box = helpers.readSendTaskBox(text, names);
    return [box.note, box.place, box.inside];
  };
  assert.deepEqual(read(""), ["", null, ""]);
  assert.deepEqual(read("  sase "), ["sase", null, ""]);
  assert.deepEqual(read("#"), ["", "section", ""]);
  assert.deepEqual(read("#ideas"), ["", "section", "ideas"]);
  assert.deepEqual(read("sase #ideas for iOS "), ["sase", "section", "ideas for iOS"]);
  assert.deepEqual(read("question/disk#notes"), ["question/disk", "section", "notes"]);
  assert.deepEqual(read("sase+upg"), ["sase", "task", "upg"]);
  // The first mark wins, so a section can hold the other one.
  assert.deepEqual(read("dev#C++ notes"), ["dev", "section", "C++ notes"]);
  assert.deepEqual(read("sase+upg#ideas"), ["sase", "task", "upg#ideas"]);
});

test("a plus that is part of a note's name stays in the name", () => {
  const read = (text) => {
    const box = helpers.readSendTaskBox(text, ["C++", "dev"]);
    return [box.note, box.place, box.inside];
  };
  assert.deepEqual(read("c+"), ["c+", null, ""]);
  assert.deepEqual(read("c++"), ["c++", null, ""]);
  assert.deepEqual(read(" c++#ideas"), ["c++", "section", "ideas"]);
  assert.deepEqual(read("c+++upg"), ["c++", "task", "upg"]);
  assert.deepEqual(read("dev+upg"), ["dev", "task", "upg"]);
  assert.deepEqual(read("+upg"), ["", "task", "upg"]);
});

test("lists this note first, then each kind in order", async () => {
  const { notes } = await screenFor("dev.md");
  assert.deepEqual(notes.map((note) => `${note.kind} ${note.name}`), [
    "area dev",
    "area bob",
    "area c++",
    "area food",
    "area garden",
    "area garage",
    "area sase",
    "area travel",
    "project dev_loop",
    "project dev_plex_hack_patch",
    "project dev_tools_v2",
    "project garden_fence",
    "project sase_agents",
    "project travel_2027",
    "notebook dev_empty",
    "notebook dev_ideas",
    "notebook dev_tools",
    "notebook garden_beds",
    "notebook sase_ideas",
    "prose essay",
    "record question/album_names",
    "record question/disk_life",
    "record question/doubles",
  ]);
  assert.deepEqual(notes.filter((note) => note.thisNote).map((note) => note.path), ["dev.md"]);
});

test("an untyped note is not offered as this note", async () => {
  const { notes, rows } = await screenFor("mac_inbox.md");
  assert.ok(notes.every((note) => !note.thisNote && note.path !== "mac_inbox.md"));
  assert.ok(notes.some((note) => note.path === "dev.md"));
  assert.ok(!rows("mac").rows.length);
});

test("a closed project can still file into itself", () => {
  const notes = helpers.collectSendTaskNotes({
    files: FILES,
    sourcePath: "dev_old_plan.md",
    moves: [],
    getFrontmatter: frontmatterOf,
  });
  assert.equal(notes[0].path, "dev_old_plan.md");
  assert.equal(notes[0].thisNote, true);
  assert.ok(!notes.some((note) => note.path === "dev_stopped.md"));
});

test("each row names what Enter does", async () => {
  const { rows } = await screenFor("dev.md");
  const screen = rows("dev");
  assert.deepEqual(screen.groups.map((group) => group.title), [
    "Stays a task",
    "Becomes a note",
  ]);
  const said = (group) => screen.groups
    .find((candidate) => candidate.id === group)
    .rows.map((row) => [row.name, row.detail, row.outcome, row.action].join(" · "));
  assert.deepEqual(said("task"), [
    "dev_loop · WIP · move · move",
    "dev_plex_hack_patch · WIP · move · move",
    `dev_tools_v2 · ${screen.rows[2].entry.noteInfo.label} · move · move`,
  ]);
  assert.deepEqual(said("note").slice(0, 3), [
    "dev · this note · pick a section · open",
    "dev_loop · WIP · pick a section · open",
    "dev_plex_hack_patch · WIP · pick a section · open",
  ]);
  assert.deepEqual(said("note").slice(-3), [
    "dev_empty · Notebook · note · file",
    "dev_ideas · Notebook · note · file",
    "dev_tools · Notebook · note · file",
  ]);
  assert.deepEqual(rows("essay").rows.map((row) => `${row.detail} · ${row.outcome}`), [
    "Prose · pick a section",
  ]);
  assert.equal(new Set(screen.rows.map((row) => row.id)).size, screen.rows.length);
});

test("the closest name leads its kind without passing another kind", async () => {
  const { rows } = await screenFor("dev.md");
  // `dev_ideas` sorts first by path, and only `sase_ideas` starts with the text.
  assert.deepEqual(groupPaths(rows("ideas"), "note"), ["dev_ideas.md", "sase_ideas.md"]);
  assert.deepEqual(groupPaths(rows("sase_i"), "note"), ["sase_ideas.md"]);
  assert.deepEqual(groupPaths(rows("garden"), "note"), [
    "garden.md",
    "garden_fence.md",
    "garden_beds.md",
  ]);
  // An exact notebook name leads the group; a kind's own word finds it too.
  assert.equal(rows("dev_ideas").rows[0].path, "dev_ideas.md");
  assert.deepEqual(groupPaths(rows("prose"), "note"), ["essay.md"]);
  assert.ok(groupPaths(rows("notebook"), "note").every((name) => !name.startsWith("question/")));
});

test("records wait for text and match on album/record", async () => {
  const { rows } = await screenFor("dev.md");
  assert.ok(rows("").rows.every((row) => !row.path.startsWith("question/")));
  assert.deepEqual(rows("question/disk").rows.map((row) => [row.name, row.outcome]), [
    ["question/disk_life", "note"],
  ]);
  assert.deepEqual(rows("disk_l").rows.map((row) => row.path), ["question/disk_life.md"]);
  // The word "record" is on every record's row, but it names none of them.
  assert.deepEqual(rows("record").rows, []);
});

test("a flood of records is cut and counted", () => {
  const limit = helpers.SEND_TASK_RECORD_LIMIT;
  const album = { path: "eat.md", basename: "eat" };
  const records = Array.from({ length: limit + 7 }, (_, index) => {
    const name = `spot_${String(index).padStart(3, "0")}`;
    return { path: `eat/${name}.md`, basename: name };
  });
  const notes = helpers.collectSendTaskNotes({
    files: [album, ...records],
    sourcePath: "dev.md",
    getFrontmatter: (file) => ({ type: file === album ? "[[album]]" : "[[record]]" }),
  });
  const screen = helpers.buildSendTaskNoteRows({ notes, query: "eat/spot" });
  assert.equal(screen.rows.length, limit);
  assert.equal(screen.moreRecords, 7);
  const last = helpers.buildSendTaskNoteRows({ notes, query: "eat/spot_056" });
  assert.deepEqual(last.rows.map((row) => row.name), ["eat/spot_056"]);
  assert.equal(last.moreRecords, 0);
});

test("a hash or Tab looks inside the note the rules name", async () => {
  const { notes, rows } = await screenFor("dev.md");
  const inside = (text, options = {}) => {
    const screen = rows(text);
    const row = screen.rows[options.at || 0];
    const result = helpers.resolveSendTaskNote({ notes, text, row, ...options });
    return result.ok ? result.note.route : result.code;
  };
  // An empty box means this note, whatever is highlighted.
  assert.equal(rows("").rows[0].path, "bob.md");
  assert.equal(inside("", { key: "#" }), "dev");
  assert.equal(inside("", { key: "Tab" }), "bob");
  // A full name beats the highlight, in any case.
  assert.equal(rows("dev").rows[0].path, "dev_loop.md");
  assert.equal(inside("dev", { key: "#" }), "dev");
  assert.equal(inside("DEV", { key: "#", at: 2 }), "dev");
  assert.equal(inside("dev", { key: "Tab" }), "dev");
  assert.equal(inside("garage", { key: "#" }), "home/garage");
  assert.equal(inside("question/disk_life", { key: "#" }), "question/disk_life");
  // Tab follows a row the arrow keys chose.
  assert.equal(inside("dev", { key: "Tab", at: 1, moved: true }), "dev_plex_hack_patch");
  assert.equal(inside("dev", { key: "#", at: 1, moved: true }), "dev");
  // Otherwise the highlight decides.
  assert.equal(inside("dev_p", { key: "#" }), "dev_plex_hack_patch");
  assert.equal(inside("question/d", { key: "#", at: 1 }), "question/doubles");
  assert.equal(inside("nothing like it", { key: "#" }), "no_note");
});

test("a note bob can't file into says so", async () => {
  const { notes } = await screenFor("mac_inbox.md");
  const result = helpers.resolveSendTaskNote({ notes, text: "", key: "#" });
  assert.equal(result.ok, false);
  assert.match(result.message, /This note can't take a filed task/);
});

test("quotes text that bob would respell or split", () => {
  const selector = (text) => helpers.readSendTaskSection(text).selector;
  assert.equal(selector("  "), "");
  assert.equal(selector("ideas"), "ideas");
  assert.equal(selector("future  work"), "future-work");
  assert.equal(selector("2026 goals"), "2026-goals");
  assert.equal(selector("iOS ideas"), '"iOS ideas"');
  assert.equal(selector("c++ & rust"), '"c++ & rust"');
  assert.equal(selector("éclair"), '"éclair"');
  assert.equal(selector('say "hi"'), '"say \\"hi\\""');
  assert.equal(selector("a\\b"), '"a\\\\b"');
  // Typed quotes mean this exact heading, closed or not.
  assert.equal(selector('"futur"'), '"futur"');
  assert.equal(selector('"iOS stu'), '"iOS stu"');
  assert.equal(selector('"'), "");
});

test("the rows are the headings bob will use or write", () => {
  const cases = [
    ["dev", "", ["Future Work", "Ideas for iOS", "C++ & Rust", "API Design", "2026 goals"]],
    ["dev", "future work", ["Future Work"]],
    ["dev", "Future Work", ["Future Work"]],
    ["dev", "work", ["Future Work", "+ Work"]],
    ["dev", "plans", ["+ Plans"]],
    ["dev", "new thing", ["+ New Thing"]],
    ["dev", "iOS stuff", ["+ iOS stuff"]],
    ["dev", "éclair", ["+ éclair"]],
    ["dev", 'say "hi"', ['+ say "hi"']],
    ["dev", "a\\b", ["+ a\\b"]],
    ["home/garage", "shelves", ["Shelves"]],
    ["dev_ideas", "git", ["Git"]],
    ["dev_ideas", "plans", ["+ Plans"]],
    ["dev_empty", "ideas", ["+ Ideas"]],
    ["essay", "fixes", ["Fixes"]],
    ["question/disk_life", "notes", ["Notes"]],
  ];
  for (const [note, text, expected] of cases) {
    const screen = askBob(note, text);
    assert.deepEqual(titles(screen), expected, `${note}#${text}`);
    assert.equal(screen.message, "");
    assert.equal(screen.ready, true);
  }
  const [row] = askBob("dev", "iOS stuff").rows;
  assert.equal(row.section, '"iOS stuff"');
  assert.equal(row.outcome, "new section");
  assert.match(row.consequence, /creates ## iOS stuff/);
  assert.equal(askBob("dev_ideas", "git").rows[0].detail, "1 note");
});

test("a near miss offers the real heading first and the exact one below", () => {
  const cases = [
    ["dev", "futur", ["Future Work", "+ futur"], ["futur", '"futur"']],
    ["dev", '"futur"', ["Future Work", "+ futur"], ['"futur"']],
    ["dev", "2026", ["2026 goals", "+ 2026"], ["2026", '"2026"']],
    ["essay", "cau", ["1. Causes", "+ cau"], ["cau", '"cau"']],
    ["question/disk_life", "read", ["Readings", "+ read"], ["read", '"read"']],
    // One letter off: bob names the heading but sends no row for it.
    ["dev", "futre work", ["Future Work", "+ futre work"], ["futre-work", '"futre work"', ""]],
    ["dev", "Futre Work", ["Future Work", "+ Futre Work"], ['"Futre Work"', "futre-work", ""]],
    ["dev", "-ideas", ["Ideas for iOS", "+ -ideas"], ["-ideas", '"-ideas"', ""]],
    ["essay", "fixs", ["Fixes", "+ fixs"], ["fixs", '"fixs"', ""]],
    ["question/disk_life", "readngs", ["Readings", "+ readngs"], ["readngs", '"readngs"', ""]],
    ["dev_ideas", "dockr", ["Docker", "+ Dockr"], ["dockr", ""]],
    ["dev_ideas", "Dockr", ["Docker", "+ Dockr"], ['"Dockr"', "dockr", ""]],
    // Bob keeps a notebook heading that only starts another one to itself.
    ["dev_ideas", "gi", ["Git"], ["gi", '"gi"']],
  ];
  for (const [note, text, expected, asked] of cases) {
    const screen = askBob(note, text);
    assert.deepEqual(titles(screen), expected, `${note}#${text}`);
    assert.deepEqual(screen.asked, asked, `${note}#${text}`);
  }
});

test("a new heading never leads while a missed one is still unknown", () => {
  for (const [note, texts] of Object.entries(bob.typed)) {
    for (const text of texts) {
      const { steps } = askBob(note, text);
      const last = steps[steps.length - 1];
      for (const step of steps) {
        const first = step.rows[0];
        if (first && first.creates && last.rows[0] !== undefined && !last.rows[0].creates) {
          assert.equal(step.ready, false, `${note}#${text}`);
        }
      }
      // The new heading is the last row, and there is at most one.
      const creates = last.rows.map((row) => row.creates);
      if (text) assert.ok(creates.indexOf(true) === -1 || creates.indexOf(true) === creates.length - 1);
    }
  }
});

test("changed wording from bob falls back to every heading", () => {
  const section = helpers.readSendTaskSection("futre work");
  const replies = new Map([
    ["futre-work", { ok: true, candidates: [], warnings: ["did you mean `## The Future`?"] }],
    ['"futre work"', bob.sections.dev['"futre work"']],
    ["", bob.sections.dev[""]],
  ]);
  const screen = helpers.buildSendTaskSectionRows(section, replies);
  assert.equal(screen.rows[0].title, "Future Work");
  assert.equal(screen.rows.length, 6);
  assert.equal(screen.rows[5].creates, true);
});

test("a note with no sections suggests the usual two", () => {
  for (const note of ["sase", "dev_empty", "question/album_names"]) {
    const screen = askBob(note, "");
    assert.deepEqual(titles(screen), ["+ Future Work", "+ Notes"], note);
    assert.deepEqual(screen.rows.map((row) => row.section), ['"Future Work"', '"Notes"']);
  }
});

test("a heading bob refuses is explained, not offered", () => {
  const reserved = askBob("dev", "tasks");
  assert.deepEqual(titles(reserved), []);
  assert.equal(reserved.message, "tasks is a reserved section heading");
  assert.deepEqual(reserved.asked, ["tasks"]);

  const doubled = askBob("food", "ideas");
  assert.deepEqual(titles(doubled), ["Future Ideas"]);
  assert.match(doubled.message, /matches more than one heading/);
  assert.match(askBob("question/doubles", "ideas").message, /2 sections titled “Ideas”/);

  const tools = askBob("dev_tools", "git");
  assert.ok(tools.rows.length === 2 && tools.rows.every((row) => row.disabled));
  assert.match(tools.rows[0].reason, /2 sections titled “Git”/);
  assert.equal(new Set(tools.rows.map((row) => row.id)).size, 2);

  const silent = askBob("sase", "C++");
  assert.deepEqual(titles(silent), []);
  assert.equal(silent.message, "Bob can't file under “C++” here");
});

test("rows wait for bob and pass on a failure", () => {
  const section = helpers.readSendTaskSection("ideas");
  const waiting = helpers.buildSendTaskSectionRows(section, new Map());
  assert.deepEqual([waiting.rows.length, waiting.ready, waiting.message], [0, false, ""]);
  const failed = helpers.buildSendTaskSectionRows(
    section,
    new Map([["ideas", { ok: false, message: "Update bob to file tasks as notes" }]]),
  );
  assert.deepEqual(
    [failed.rows.length, failed.ready, failed.message],
    [0, true, "Update bob to file tasks as notes"],
  );
  // A note's sections stay unknown on failure: no usual ones to create.
  const empty = helpers.readSendTaskSection("");
  assert.deepEqual(
    helpers.buildSendTaskSectionRows(empty, new Map([["", { ok: false }]])).rows,
    [],
  );
});

test("Enter files a single, ordinary task at once", () => {
  for (const name of ["plain", "reading", "refused"]) {
    assert.deepEqual(helpers.sendTaskConfirmReasons(bob.merges[name]), [], name);
  }
  // A checkbox made plain is in the `plain` report; a link that leaves Today
  // carries the same tone.
  const [merge] = bob.merges.plain.merges;
  assert.deepEqual(merge.consequences.map((note) => note.kind), ["checkboxes_plain"]);
  const pruned = { ...merge, links_pruned: 1, consequences: [
    { kind: "link_pruned", tone: "info", text: "“Try the noodle place” leaves FOOD" },
  ] };
  assert.deepEqual(helpers.sendTaskConfirmReasons({ merges: [pruned], warnings: [] }), []);
  assert.deepEqual(helpers.sendTaskConfirmReasons(null), []);
  assert.equal(helpers.formatSendTaskConfirm([]), "");
});

test("Enter asks once more, and says why", () => {
  const prompt = (report, stops) =>
    helpers.formatSendTaskConfirm(helpers.sendTaskConfirmReasons(report, stops));
  const stops = [{ name: "sase-249", status: "running 12m" }];
  assert.equal(prompt(bob.merges.several), "Enter again to file: files 2 tasks");
  assert.equal(
    prompt(bob.merges.plain, stops),
    "Enter again to file: stops 🤖 sase-249 · running 12m",
  );
  assert.equal(
    prompt(bob.merges.project),
    "Enter again to file: cancels the project “Mend the fence”",
  );
  assert.match(prompt(bob.merges.waits), /“Wait for the disk” waited on “Buy a disk”/);
  assert.equal(
    prompt({ ...bob.merges.plain, warnings: [{ code: "x", message: "agent name is invalid" }] }),
    "Enter again to file: agent name is invalid",
  );
  assert.deepEqual(
    helpers.sendTaskConfirmReasons(bob.merges.several, stops).map((reason) => reason.kind),
    ["several", "agent"],
  );
});

test("a reading stays open, so it stops no agent and cancels nothing", () => {
  assert.deepEqual(
    helpers.sendTaskConfirmReasons(bob.merges.reading, [{ name: "sase-249", status: "" }]),
    [],
  );
});

test("a task that is already filed is not counted", () => {
  const [merge] = bob.merges.plain.merges;
  const report = { merges: [merge, { ...merge, outcome: "unchanged" }], warnings: [] };
  assert.deepEqual(helpers.sendTaskConfirmReasons(report), []);
});
