// Gmail task indicator: the GI vectors from bob-cli
// `docs/mail-link-marks.md`, the shared `P-*` wire vectors, and the
// `bob-gmail-tasks` item running on a small in-memory vault with the real
// freshness memo behind it.
process.env.TZ = "UTC";
process.env.XDG_CONFIG_HOME = "/definitely/missing/gmail-tasks-test";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const test = require("node:test");
const { BOB_CLI_SKIP, bobCliFixturePath } = require("./bob-cli-checkout.cjs");

class TestMarkdownView {}
class TestPlugin {
  constructor(app) { this.app = app; }
  addCommand(command) { (this.commands ||= []).push(command); }
  registerEvent(ref) { (this.refs ||= []).push(ref); }
}
const notices = [];
class TestNotice { constructor(message) { notices.push(String(message)); } }
class TestMenu {
  constructor() { this.items = []; TestMenu.last = this; }
  addItem(build) {
    const item = {
      setTitle(title) { this.title = title; return this; },
      setIcon(icon) { this.icon = icon; return this; },
      onClick(run) { this.run = run; return this; },
    };
    build(item);
    this.items.push(item);
    return this;
  }
  showAtMouseEvent() {}
}

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Menu: TestMenu,
      Notice: TestNotice,
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: () => ({}),
      setIcon: (node, name) => { node.iconName = name; },
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;
const h = LedgerToolsPlugin.helpers;

const TODAY = "2026-11-07";
const NOON = Date.parse("2026-11-07T12:00:00Z");
const LEASE = "mail/2026/261107_lease.md";
const LEASE_LINK = "[[mail/2026/261107_lease|Lease]]";
const mail = (who, turn, turnSince) => ({ type: "[[mail]]", who, turn, turn_since: turnSince });
const ADA_REPLIED = mail("Ada", "yours", "2026-11-05T09:00:00");
const ADA_WAITING = mail("Ada", "theirs", "2026-11-05T09:00:00");

// --- A small vault ----------------------------------------------------------

class El {
  constructor(tag) {
    Object.assign(this, { tag, children: [], attrs: {}, handlers: {}, textContent: "", className: "" });
    const names = () => new Set(this.className.split(/\s+/).filter(Boolean));
    const write = (set) => { this.className = [...set].join(" "); };
    this.classList = {
      add: (name) => write(names().add(name)),
      remove: (name) => { const set = names(); set.delete(name); write(set); },
      contains: (name) => names().has(name),
    };
  }
  createEl(tag, { cls = "" } = {}) {
    const child = new El(tag);
    child.className = cls;
    this.children.push(child);
    return child;
  }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  removeAttribute(name) { delete this.attrs[name]; }
  addEventListener(name, run) { this.handlers[name] = run; }
}

// Notes are strings; mail notes are their frontmatter objects.
class Vault {
  constructor(notes) {
    this.notes = new Map(Object.entries(notes));
    this.listeners = {};
    this.reads = [];
    this.holdReads = false;
    this.held = [];
    this.failReads = false;
    this.leaves = [];
    const on = (event, run) => {
      (this.listeners[event] ||= []).push(run);
      return { event, run };
    };
    // Anything not listed here (`modify`, `process`, `create`, …) is a
    // write or an unplanned read, and throws when the pill calls it.
    this.app = {
      vault: {
        on,
        getAbstractFileByPath: (path) => (this.notes.has(path) ? this.file(path) : null),
        getMarkdownFiles: () => [...this.notes.keys()].map((path) => this.file(path)),
        cachedRead: (file) => this.read(file.path),
      },
      metadataCache: {
        on,
        getFileCache: (file) => this.cache(file.path),
        getFirstLinkpathDest: (target) => {
          const wanted = String(target).toLowerCase();
          const path = [...this.notes.keys()].find((candidate) => {
            const bare = candidate.replace(/\.md$/, "").toLowerCase();
            return bare === wanted || bare.endsWith(`/${wanted}`);
          });
          return path ? this.file(path) : null;
        },
      },
      workspace: {
        on: () => ({}),
        onLayoutReady: (run) => { this.layoutReady = run; },
        trigger: () => {},
        iterateAllLeaves: (visit) => this.leaves.forEach(visit),
        revealLeaf: () => {},
        setActiveLeaf: (leaf) => { this.active = leaf; },
        getLeaf: (kind) => {
          assert.equal(kind, "tab");
          const leaf = {};
          leaf.openFile = async (file) => { this.openIn(leaf, file.path); };
          return leaf;
        },
      },
      plugins: {
        plugins: { "obsidian-tasks-plugin": { getTasks: () => this.tasks(), getState: () => this.tasksState } },
      },
    };
    this.tasksState = "Warm";
  }

  file(path) { return { path, name: path.split("/").pop(), extension: "md" }; }

  emit(event, ...args) { for (const run of this.listeners[event] || []) run(...args); }

  read(path) {
    this.reads.push(path);
    if (this.failReads) return Promise.reject(new Error("read failed"));
    const text = this.notes.get(path);
    if (!this.holdReads) return Promise.resolve(text);
    return new Promise((resolve) => this.held.push(() => resolve(text)));
  }

  cache(path) {
    const note = this.notes.get(path);
    if (note && typeof note === "object") return { frontmatter: note };
    const at = (line) => ({ start: { line } });
    const cache = { listItems: [], links: [], tags: [] };
    String(note || "").split("\n").forEach((text, line) => {
      const item = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[(.)\]\s)?/.exec(text);
      if (item) cache.listItems.push({ position: at(line), ...(item[1] === undefined ? {} : { task: item[1] }) });
      for (const [, link] of text.matchAll(/(?<!!)\[\[([^\]|]+)/g)) cache.links.push({ link, position: at(line) });
      for (const [tag] of text.matchAll(/(?<=\s)#[\w/-]+/g)) cache.tags.push({ tag, position: at(line) });
    });
    return cache;
  }

  // What the Tasks plugin caches: the task line alone, never its children.
  // Like Tasks, it hands back the same objects until a note changes.
  // `frozenTasks` holds that cache back, as when it lags an edit.
  tasks() {
    if (this.frozenTasks) return this.frozenTasks;
    const key = JSON.stringify([...this.notes]);
    if (this.taskCache && this.taskCache.key === key) return this.taskCache.tasks;
    const types = { " ": "TODO", "*": "TODO", "/": "IN_PROGRESS", "?": "ON_HOLD", x: "DONE", "-": "CANCELLED" };
    const tasks = [];
    for (const [path, note] of this.notes) {
      if (typeof note !== "string") continue;
      let fenced = false;
      note.split("\n").forEach((text, lineNumber) => {
        if (/^\s*```/.test(text)) fenced = !fenced;
        const match = /^\s*(?:[-*+]|\d+[.)])\s+\[(.)\]\s+(.*)$/.exec(text);
        if (!match || fenced || !/(?:^|\s)#task(?:\s|$)/.test(match[2])) return;
        tasks.push({
          path,
          lineNumber,
          originalMarkdown: text,
          description: match[2],
          tags: match[2].match(/#[\w/-]+/g) || [],
          status: { symbol: match[1], type: types[match[1]] },
        });
      });
    }
    this.taskCache = { key, tasks };
    return tasks;
  }

  edit(path, note) {
    this.notes.set(path, note);
    const leaf = this.leaves.find((candidate) => candidate.view.file.path === path);
    if (leaf) leaf.view.text = note;
    this.emit("changed", this.file(path));
  }

  remove(path) {
    this.notes.delete(path);
    this.emit("deleted", this.file(path));
  }

  openIn(leaf, path) {
    const view = new TestMarkdownView();
    view.file = this.file(path);
    view.text = this.notes.get(path);
    view.cursor = null;
    view.editor = {
      getValue: () => view.text,
      setCursor: (position) => { view.cursor = position; },
      scrollIntoView: () => {},
      focus: () => { view.focused = true; },
    };
    leaf.view = view;
    this.leaves.push(leaf);
    this.active = leaf;
  }

  // The live line the last jump landed on.
  get landed() {
    const view = this.active && this.active.view;
    return view && view.cursor ? view.text.split("\n")[view.cursor.line] : null;
  }
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

// A running pill. `start` leaves out layout-ready so cold states can be seen.
function pillOn(t, notes, { ready = true } = {}) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: NOON });
  notices.length = 0;
  const vault = new Vault(notes);
  const plugin = new LedgerToolsPlugin(vault.app);
  const items = [];
  plugin.addStatusBarItem = () => { const el = new El("div"); items.push(el); return el; };
  plugin.isTodayCacheReady = () => plugin.todayReady !== false;
  plugin.minuteTicks = new Map();
  plugin.subscribeMinuteTick = (name, run) => plugin.minuteTicks.set(name, run);
  plugin.unsubscribeMinuteTick = (name) => plugin.minuteTicks.delete(name);
  plugin.setupGmailTasksIndicator();
  const [el] = items;
  const pill = {
    vault,
    plugin,
    el,
    button: (kind) => el.children.find((child) => child.attrs["data-kind"] === kind),
    part: (kind, name) => pill.button(kind).children.find((child) => child.className === `bob-gmail-tasks-${name}`),
    text: (kind) => {
      const shown = !el.classList.contains("bob-gmail-tasks-hidden") && !("hidden" in pill.button(kind).attrs);
      return shown ? pill.part(kind, "count").textContent : "";
    },
    get counts() { return [pill.text("news"), pill.text("due")]; },
    async settle() {
      for (let round = 0; round < 8; round += 1) {
        t.mock.timers.tick(200);
        await flush();
      }
      return pill;
    },
    async tasksChanged() {
      plugin.freshnessTasksGen += 1;
      plugin.scheduleGmailTasksStatusBar();
      return pill.settle();
    },
    async minute() {
      plugin.minuteTicks.get("gmail-tasks-status-bar")();
      return pill.settle();
    },
    async click(kind) {
      pill.button(kind).handlers.click();
      await pill.settle();
      return vault.landed;
    },
    async command(id) {
      plugin.commands.find((command) => command.id === id).callback();
      await pill.settle();
      return vault.landed;
    },
  };
  if (ready) vault.layoutReady();
  return pill;
}

// --- Wire rule ----------------------------------------------------------------

test("P-* predicate vectors from bob-cli wire the same mail notes", { skip: BOB_CLI_SKIP }, () => {
  const { vectors } = JSON.parse(fs.readFileSync(bobCliFixturePath("mail_close", "vectors.json"), "utf8"));
  const predicate = vectors.filter((vector) => vector.kind === "predicate");
  assert.ok(predicate.length >= 17);
  for (const vector of predicate) {
    const files = vector.vault_files.map((path) => ({ path }));
    const resolve = (target) => {
      const bare = (path) => path.split("/").pop().replace(/\.md$/, "");
      const path = vector.link_to_path[target] || (files.find((file) => bare(file.path) === target) || {}).path;
      if (!path || h.gmailTaskBareTargetIsAmbiguous(target, files)) return null;
      return { path, frontmatter: vector.notes[path] };
    };
    // A hidden row is the pill's own exclusion (GI15), not a wire question.
    const wires = vector.task_hidden ? [] : h.gmailTaskWires(vector.line, vector.children, resolve);
    assert.deepEqual(wires.map((wire) => wire.path), vector.expect_notes, vector.id);
  }
});

test("a wire says where it came from, and the first firing one carries the reply", () => {
  const notes = { "mail/a": ADA_WAITING, "mail/b": mail("Bo", "yours", "2026-11-06T09:00:00") };
  const resolve = (target) => (notes[target] ? { path: `${target}.md`, frontmatter: notes[target] } : null);
  const line = "- [ ] #task [[mail/a]] [fresh:: 2026-11-05]";
  const wires = h.gmailTaskWires(line, ["\t- [[mail/b]]", "\t- [[mail/a]]"], resolve);
  assert.deepEqual(wires.map(({ path, source, end }) => [path, source, end]), [
    ["mail/a.md", "line", line.indexOf("]]") + 2],
    ["mail/b.md", "child", -1],
  ]);
  assert.equal(h.gmailTaskReplyWire(line, wires, TODAY).path, "mail/b.md");
  assert.equal(h.gmailTaskReplyWire(line, wires.slice(0, 1), TODAY), null);
});

// --- GI vectors -----------------------------------------------------------------

const NEWS = ["1", ""];
const DUE = ["", "1"];
const DARK = ["", ""];
const VECTORS = [
  ["GI1 unconfirmed Ready task, their turn", `- [ ] #task Reply ${LEASE_LINK}`, ADA_WAITING, NEWS],
  ["GI1 unconfirmed Ready task, your turn", `- [ ] #task Reply ${LEASE_LINK}`, ADA_REPLIED, NEWS],
  ["GI2 reply on a later day than the stamp, also stale",
    `- [ ] #task Reply ${LEASE_LINK} [fresh:: 2026-10-20]`, ADA_REPLIED, NEWS],
  ["GI3 same-day reply with the unblocked marker",
    `- [ ] #task Reply ${LEASE_LINK} [fresh:: 2026-11-07] [unblocked:: 2026-11-07]`,
    mail("Ada", "yours", "2026-11-07T10:00:00"), NEWS],
  ["GI4 same-day reply without the marker (known limit)",
    `- [ ] #task Reply ${LEASE_LINK} [fresh:: 2026-11-07]`, mail("Ada", "yours", "2026-11-07T10:00:00"), DARK],
  ["GI5 the marked same-day reply, the next morning",
    `- [ ] #task Reply ${LEASE_LINK} [fresh:: 2026-11-06] [unblocked:: 2026-11-06]`,
    mail("Ada", "yours", "2026-11-06T10:00:00"), DUE],
  ["GI6 overdue #awaiting_reply",
    `- [ ] #task #awaiting_reply Reply ${LEASE_LINK} [fresh:: 2026-11-04] [scheduled:: 2026-11-06]`, ADA_WAITING, DUE],
  ["GI6 a deferral due today",
    `- [ ] #task Reply ${LEASE_LINK} [fresh:: 2026-11-04] [scheduled:: 2026-11-07]`, ADA_WAITING, DUE],
  ["GI7 past its freshness interval", `- [ ] #task Reply ${LEASE_LINK} [fresh:: 2026-10-29]`, ADA_WAITING, DUE],
  ["GI8 Blocked with a strictly newer reply",
    `- [?] #task #awaiting_reply Reply ${LEASE_LINK} [fresh:: 2026-11-04] [scheduled:: 2026-11-20]`, ADA_REPLIED, NEWS],
  ["GI9 Blocked with a future hold",
    `- [?] #task #awaiting_reply Reply ${LEASE_LINK} [fresh:: 2026-11-04] [scheduled:: 2026-11-20]`, ADA_WAITING, DARK],
  ["GI9 Blocked with no news", `- [?] #task Reply ${LEASE_LINK} [fresh:: 2026-10-01]`, ADA_WAITING, DARK],
  ["GI10 Next due only for its daily review", `- [*] #task Reply ${LEASE_LINK} [fresh:: 2026-11-01]`, ADA_WAITING, DARK],
  ["GI10 In Progress due only for its daily review",
    `- [/] #task Reply ${LEASE_LINK} [fresh:: 2026-11-01]`, ADA_WAITING, DARK],
  ["GI11 direct child wire", "- [ ] #task Reply\n  - [[mail/2026/261107_lease]]", ADA_WAITING, NEWS],
  ["GI12 checkbox child", "- [ ] #task Reply\n  - [ ] [[mail/2026/261107_lease]]", ADA_WAITING, DARK],
  ["GI12 nested bullet", "- [ ] #task Reply\n  - notes\n    - [[mail/2026/261107_lease]]", ADA_WAITING, DARK],
  ["GI12 prose mention", "- [ ] #task Reply\n  - see [[mail/2026/261107_lease]] first", ADA_WAITING, DARK],
  ["GI13 two wires on one task", `- [ ] #task Reply ${LEASE_LINK}\n  - [[mail/2026/261108_oak]]`, ADA_WAITING, NEWS],
  ["GI14 two tasks on one thread",
    `- [ ] #task Reply ${LEASE_LINK}\n- [ ] #task Call\n  - [[mail/2026/261107_lease]]`, ADA_WAITING, ["2", ""]],
  ["GI15 done row", `- [x] #task Reply ${LEASE_LINK}`, ADA_REPLIED, DARK],
  ["GI15 cancelled row", `- [-] #task Reply ${LEASE_LINK}`, ADA_REPLIED, DARK],
  ["GI15 #hide", `- [ ] #task #hide Reply ${LEASE_LINK}`, ADA_REPLIED, DARK],
  ["GI15 fenced row", `\`\`\`\n- [ ] #task Reply ${LEASE_LINK}\n\`\`\``, ADA_REPLIED, DARK],
  ["GI15 fenced child", "- [ ] #task Reply\n  ```\n  - [[mail/2026/261107_lease]]\n  ```", ADA_REPLIED, DARK],
  ["GI15 frontmatter", `---\nx: 1\n- [ ] #task Reply ${LEASE_LINK}\n---\ntext`, ADA_REPLIED, DARK, { skipTasks: true }],
];
const vectorNotes = (note, facts, path = "job.md") => ({
  [path]: note,
  [LEASE]: facts,
  "mail/2026/261108_oak.md": mail("Bo", "theirs", "2026-11-03T09:00:00"),
});

for (const [name, note, facts, expected, options = {}] of VECTORS) {
  test(name, async (t) => {
    const pill = pillOn(t, vectorNotes(note, facts), { ready: false });
    // Tasks itself never caches a frontmatter line.
    if (options.skipTasks) pill.vault.frozenTasks = [];
    pill.vault.layoutReady();
    await pill.settle();
    assert.deepEqual(pill.counts, expected);
  });
}

test("GI15 _conflicts and _templates notes never count, for either kind of wire", async (t) => {
  for (const path of ["_conflicts/job.md", "notes/_templates/job.md"]) {
    t.mock.timers.reset();
    const note = `- [ ] #task Reply ${LEASE_LINK}\n- [ ] #task Call\n  - [[mail/2026/261107_lease]]`;
    const pill = await pillOn(t, vectorNotes(note, ADA_REPLIED, path)).settle();
    assert.deepEqual(pill.counts, DARK, path);
    assert.deepEqual(pill.vault.reads, [], path);
  }
});

test("the pill counts a reply exactly when the row's badge shows", async (t) => {
  let checked = 0;
  for (const [name, note, facts] of VECTORS) {
    if (/GI1 |GI11|GI13|GI14|GI15/.test(name)) continue; // new rows, and rows the pill excludes
    t.mock.timers.reset();
    const pill = await pillOn(t, vectorNotes(note, facts)).settle();
    const lines = note.split("\n");
    const badge = pill.plugin.mailReplyBadgeForRow(lines[0], lines, 0, "job.md", TODAY, new Date());
    if (/GI12/.test(name)) assert.equal(badge, null, name);
    else assert.equal(pill.text("news") === "1", badge !== null, name);
    checked += 1;
  }
  assert.ok(checked >= 12);
});

// --- Model copy and order ------------------------------------------------------

const MIXED = {
  "job.md": [
    `- [ ] #task Oldest reply ${LEASE_LINK} [fresh:: 2026-10-20] ^oldest`,
    "- [ ] #task New one [[mail/2026/261108_oak]] [created:: 2026-11-02]",
    "- [/] #task Newer reply [[mail/2026/261109_elm]] [fresh:: 2026-11-01]",
    "- [?] #task Hold reply [[mail/2026/261110_fir]] [fresh:: 2026-11-01]",
  ].join("\n"),
  "house.md": [
    `- [ ] #task #awaiting_reply Chase ${LEASE_LINK} [fresh:: 2026-11-06] [scheduled:: 2026-11-07]`,
    "- [ ] #task Look again [[mail/2026/261108_oak]] [fresh:: 2026-11-06] [scheduled:: 2026-11-07]",
    "- [ ] #task Rot [[mail/2026/261108_oak]] [fresh:: 2026-10-29]",
  ].join("\n"),
  [LEASE]: mail("Ada", "yours", "2026-10-29T12:00:00"),
  "mail/2026/261108_oak.md": mail("Bo <b>\nx", "theirs", "2026-11-03T09:00:00"),
  "mail/2026/261109_elm.md": mail("Cy", "yours", "2026-11-05T12:00:00"),
  "mail/2026/261110_fir.md": mail("Di", "yours", "2026-11-06T12:00:00"),
};

test("lists are ordered, and the tooltip and name say why without \"unread\"", async (t) => {
  const pill = await pillOn(t, MIXED).settle();
  // The house chase was confirmed after Ada's reply, so it is due, not news.
  assert.deepEqual(pill.counts, ["4", "3"]);
  assert.equal(pill.button("news").attrs["aria-label"], [
    "4 new or replied email tasks",
    "↩ Ada · 9d — job",
    "New · Bo <b> — job",
    "↩ Cy · 2d — job",
    "+1 more",
  ].join("\n"));
  assert.equal(pill.button("due").attrs["aria-label"], [
    "3 email tasks due again",
    "Follow-up due · Ada — house",
    "Returned today · Bo <b> — house",
    "Stale 2d · Bo <b> — house",
  ].join("\n"));
  assert.equal(pill.part("news", "name").textContent, "4 new or replied email tasks");
  assert.equal(pill.button("news").attrs["aria-labelledby"], pill.part("news", "name").attrs.id);
  assert.equal(pill.part("news", "icon").iconName, "mail");
  assert.equal(pill.part("due", "icon").iconName, "mail-open");
  assert.doesNotMatch(JSON.stringify(pill.plugin.gmailTasksSnapshot.segments), /unread/i);
  assert.ok(Object.isFrozen(pill.plugin.gmailTasksSnapshot.news));
});

test("singular names, and the chevron only between two pills", async (t) => {
  const notes = { ...MIXED, "house.md": "", "job.md": MIXED["job.md"].split("\n")[0] };
  const pill = await pillOn(t, notes).settle();
  const connector = () => pill.el.children.find((child) => child.className.includes("connector")).attrs;
  assert.equal(pill.part("news", "name").textContent, "1 new or replied email task");
  assert.ok("hidden" in connector());
  pill.vault.edit("house.md", MIXED["house.md"].split("\n")[0]);
  await pill.tasksChanged();
  assert.equal(pill.part("due", "name").textContent, "1 email task due again");
  assert.ok(!("hidden" in connector()));
});

test("a changed count fades once; an unchanged one is not repainted", async (t) => {
  const pill = await pillOn(t, vectorNotes(`- [ ] #task Reply ${LEASE_LINK}`, ADA_WAITING)).settle();
  const count = pill.part("news", "count");
  assert.equal(count.attrs["data-fade"], undefined);
  const key = pill.plugin.gmailTasksParts.paintKey;
  await pill.minute();
  assert.equal(pill.plugin.gmailTasksParts.paintKey, key);
  assert.equal(count.attrs["data-fade"], undefined);
  pill.vault.edit("more.md", `- [ ] #task Again ${LEASE_LINK}`);
  await pill.tasksChanged();
  assert.equal(count.textContent, "2");
  assert.equal(count.attrs["data-fade"], "a");
  // New names under the same count repaint the tooltip without a fade.
  pill.vault.edit(LEASE, mail("Zoe", "theirs", "2026-11-05T09:00:00"));
  await pill.settle();
  assert.match(pill.button("news").attrs["aria-label"], /New · Zoe/);
  assert.equal(count.attrs["data-fade"], "a");
});

// --- Cold caches, live updates, failures ------------------------------------------

test("nothing shows while Tasks, Today or the first child reads are cold", async (t) => {
  const notes = vectorNotes(`- [ ] #task Reply ${LEASE_LINK}\n- [ ] #task Call\n  - [[mail/2026/261107_lease]]`, ADA_WAITING);
  const pill = pillOn(t, notes, { ready: false });
  assert.deepEqual(pill.counts, DARK);
  pill.vault.tasksState = "Initializing";
  pill.vault.holdReads = true;
  pill.vault.layoutReady();
  assert.deepEqual((await pill.settle()).counts, DARK);
  pill.vault.tasksState = "Warm";
  pill.plugin.todayReady = false;
  assert.deepEqual((await pill.minute()).counts, DARK);
  pill.plugin.todayReady = true;
  // Ready, but the child read is still out: not even the row link counts yet.
  assert.deepEqual((await pill.minute()).counts, DARK);
  pill.vault.held.splice(0).forEach((release) => release());
  assert.deepEqual((await pill.settle()).counts, ["2", ""]);
});

test("a later child read keeps the last complete view, and a newer change drops it", async (t) => {
  const child = (count) => `- [ ] #task Call\n${"- [ ] #task More\n  - [[mail/2026/261107_lease]]\n".repeat(count)}`;
  const pill = await pillOn(t, vectorNotes(child(1), ADA_WAITING)).settle();
  assert.deepEqual(pill.counts, ["1", ""]);
  pill.vault.holdReads = true;
  pill.vault.edit("job.md", child(3));
  await pill.tasksChanged();
  assert.deepEqual(pill.counts, ["1", ""]);
  pill.vault.edit("job.md", child(2));
  await pill.tasksChanged();
  const [stale, current] = pill.vault.held.splice(0);
  stale();
  assert.deepEqual((await pill.settle()).counts, ["1", ""]);
  current();
  assert.deepEqual((await pill.settle()).counts, ["2", ""]);
});

test("editing only a child bullet, or only a mail note's turn, updates the count", async (t) => {
  const row = "- [ ] #task Reply [fresh:: 2026-11-04]";
  const pill = await pillOn(t, vectorNotes(row, ADA_WAITING)).settle();
  assert.deepEqual(pill.counts, DARK);
  assert.deepEqual(pill.vault.reads, [], "a note without a possible child wire is never read");
  pill.vault.edit("job.md", `${row}\n  - [[mail/2026/261107_lease]]`);
  assert.deepEqual((await pill.settle()).counts, DARK);
  pill.vault.edit(LEASE, ADA_REPLIED);
  assert.deepEqual((await pill.settle()).counts, NEWS);
  assert.deepEqual(pill.vault.reads, ["job.md"], "a mail change needs no new read");
  pill.vault.edit("job.md", row);
  assert.deepEqual((await pill.settle()).counts, DARK);
});

test("mail notes appearing, moving away and notes being renamed re-check candidates", async (t) => {
  const note = "- [ ] #task Reply\n  - [[mail/2026/261107_lease]]";
  const pill = await pillOn(t, { "job.md": note }).settle();
  assert.deepEqual(pill.counts, DARK);
  pill.vault.edit(LEASE, ADA_WAITING);
  assert.deepEqual((await pill.settle()).counts, NEWS);
  pill.vault.notes.delete("job.md");
  pill.vault.notes.set("moved.md", note);
  pill.vault.emit("rename", pill.vault.file("moved.md"), "job.md");
  assert.deepEqual((await pill.tasksChanged()).counts, NEWS);
  assert.match(pill.button("news").attrs["aria-label"], /— moved$/);
  pill.vault.remove(LEASE);
  assert.deepEqual((await pill.settle()).counts, DARK);
});

test("a failed recount after a success is a muted dash; the minute tick recovers", async (t) => {
  const note = "- [ ] #task Reply\n  - [[mail/2026/261107_lease]]";
  const cold = pillOn(t, vectorNotes(note, ADA_WAITING), { ready: false });
  cold.vault.failReads = true;
  cold.vault.layoutReady();
  assert.deepEqual((await cold.settle()).counts, DARK, "never worked yet");
  cold.vault.failReads = false;
  assert.deepEqual((await cold.minute()).counts, NEWS);
  cold.vault.failReads = true;
  cold.vault.edit("job.md", `${note}\n`);
  assert.deepEqual((await cold.settle()).counts, ["–", ""]);
  assert.equal(cold.button("news").attrs["data-muted"], "true");
  assert.equal(cold.part("news", "name").textContent, "Email task count unavailable");
  await cold.click("news");
  assert.deepEqual(notices, ["Email task count unavailable"]);
  cold.vault.failReads = false;
  assert.deepEqual((await cold.minute()).counts, NEWS);
  assert.equal(cold.button("news").attrs["data-muted"], "false");
});

test("recounts are debounced, and midnight moves a row between lists", async (t) => {
  const pill = await pillOn(t, vectorNotes(
    `- [ ] #task Reply ${LEASE_LINK} [fresh:: 2026-11-07] [unblocked:: 2026-11-07]`,
    mail("Ada", "yours", "2026-11-07T10:00:00"),
  )).settle();
  assert.deepEqual(pill.counts, NEWS);
  let recounts = 0;
  const count = pill.plugin.gmailTasksCount;
  pill.plugin.gmailTasksCount = function counted(now) { recounts += 1; return count.call(this, now); };
  for (let index = 0; index < 5; index += 1) pill.plugin.scheduleGmailTasksStatusBar();
  await pill.settle();
  assert.equal(recounts, 1);
  // No editor or cursor event reaches the lane at all.
  assert.deepEqual(Object.keys(pill.vault.listeners).sort(), ["changed", "deleted", "rename", "resolved"]);
  t.mock.timers.setTime(Date.parse("2026-11-08T00:01:00Z"));
  assert.deepEqual((await pill.minute()).counts, DUE);
});

test("inside a burst the lane asks for another turn on fresh facts", (t) => {
  const pill = pillOn(t, {});
  const asked = [];
  pill.plugin.burstRefreshScheduleLane = (lane, timer, work, options) => { asked.push([lane, options]); return true; };
  pill.plugin.burstRefreshIsActive = () => true;
  pill.plugin.scheduleGmailTasksStatusBar();
  pill.plugin.burstRefreshIsActive = () => false;
  pill.plugin.scheduleGmailTasksStatusBar({ bypass: true });
  assert.deepEqual(asked, [
    ["gmail-tasks-status-bar", { freshFacts: true }],
    ["gmail-tasks-status-bar", { bypass: true }],
  ]);
});

// --- Actions -------------------------------------------------------------------------

test("clicks go to the first task, cycle and wrap; the command covers both lists", async (t) => {
  const pill = await pillOn(t, MIXED).settle();
  const rows = [...MIXED["job.md"].split("\n")];
  assert.equal(await pill.click("news"), rows[0]);
  assert.equal(pill.vault.active.view.focused, true);
  assert.equal(await pill.click("news"), rows[1]);
  assert.equal(await pill.click("news"), rows[2]);
  assert.equal(await pill.click("news"), rows[3]);
  assert.equal(await pill.click("news"), rows[0]);
  assert.equal(pill.vault.leaves.length, 1, "an open tab is reused");
  assert.match(await pill.click("due"), /Chase/);
  assert.equal(await pill.command("go-to-next-gmail-task"), rows[0]);
  for (let index = 0; index < 4; index += 1) await pill.command("go-to-next-gmail-task");
  assert.match(pill.vault.landed, /Chase/);
  assert.deepEqual(notices, []);
});

test("when the last target leaves its list the next click starts from the first", async (t) => {
  const pill = await pillOn(t, MIXED).settle();
  await pill.click("news");
  assert.match(await pill.click("news"), /New one/);
  pill.vault.edit("job.md", MIXED["job.md"].replace("[created:: 2026-11-02]", "[fresh:: 2026-11-07]"));
  await pill.tasksChanged();
  assert.match(await pill.click("news"), /Oldest reply/);
});

test("a stale target is refused, whether it moved lists, vanished or was ambiguous", async (t) => {
  const row = `- [ ] #task Reply ${LEASE_LINK}`;
  for (const [name, live] of Object.entries({
    confirmed: `${row} [fresh:: 2026-11-07] ^r`,
    closed: `- [x] #task Reply ${LEASE_LINK} ^r`,
    vanished: "nothing here",
    "wire removed": "- [ ] #task Reply ^r",
    ambiguous: `# Job\n${row} ^r\n${row} ^r`,
  })) {
    t.mock.timers.reset();
    const pill = await pillOn(t, vectorNotes(`${row} ^r`, ADA_WAITING)).settle();
    // The note has moved on; the Tasks cache has not caught up yet.
    pill.vault.frozenTasks = pill.vault.tasks();
    pill.vault.notes.set("job.md", live);
    assert.equal(await pill.click("news"), null, name);
    assert.deepEqual(notices, ["Gmail tasks changed — try again"], name);
    assert.equal(pill.vault.leaves.length, 0, `${name}: no tab opens`);
  }
});

test("a row that only moved is still found, by block ID or by its exact text", async (t) => {
  for (const id of ["", " ^r"]) {
    t.mock.timers.reset();
    const row = `- [ ] #task Reply ${LEASE_LINK}${id}`;
    const pill = await pillOn(t, vectorNotes(row, ADA_WAITING)).settle();
    pill.vault.frozenTasks = pill.vault.tasks();
    const edited = id ? row.replace("Reply", "Answer") : row;
    pill.vault.notes.set("job.md", `# Job\n\n${edited}`);
    assert.equal(await pill.click("news"), edited);
  }
});

test("a missing note says so and creates nothing; only one jump runs at a time", async (t) => {
  const pill = await pillOn(t, vectorNotes(`- [ ] #task Reply ${LEASE_LINK}`, ADA_WAITING)).settle();
  pill.vault.frozenTasks = pill.vault.tasks();
  pill.vault.notes.delete("job.md");
  assert.equal(await pill.click("news"), null);
  assert.deepEqual(notices, ["job.md not found"]);
  assert.ok(!pill.vault.notes.has("job.md"));
  const first = pill.plugin.gmailTasksGo("news");
  assert.equal(await pill.plugin.gmailTasksGo("news"), false);
  await pill.settle();
  await first;
  assert.equal(notices.length, 2);
});

test("the menu lists only what exists; hiding is per session and the command still works", async (t) => {
  const pill = await pillOn(t, { ...MIXED, "house.md": "" }).settle();
  pill.button("news").handlers.contextmenu({ preventDefault() {} });
  assert.deepEqual(TestMenu.last.items.map((item) => item.title), [
    "Go to oldest new or replied task",
    "Hide until restart",
  ]);
  await pill.click("news");
  await pill.click("news");
  TestMenu.last.items[0].run();
  await pill.settle();
  assert.match(pill.vault.landed, /Oldest reply/, "the menu always goes to the first");
  TestMenu.last.items[1].run();
  assert.deepEqual(pill.counts, DARK);
  assert.ok(pill.el.classList.contains("bob-gmail-tasks-hidden"));
  assert.match(await pill.command("go-to-next-gmail-task"), /Oldest reply/);
  await pill.command("toggle-gmail-task-indicator");
  assert.deepEqual(pill.counts, ["4", ""]);
  assert.deepEqual(notices, ["Gmail task indicator on"]);
  pill.vault.edit("job.md", "");
  await pill.tasksChanged();
  await pill.command("go-to-next-gmail-task");
  assert.equal(notices.at(-1), "No Gmail tasks to review");
});

test("no action or recount writes to the vault", async (t) => {
  const pill = await pillOn(t, MIXED).settle();
  const before = JSON.stringify([...pill.vault.notes]);
  await pill.click("news");
  await pill.click("due");
  await pill.minute();
  assert.equal(JSON.stringify([...pill.vault.notes]), before);
  const source = ["295a-gmail-tasks-model", "295b-gmail-tasks-render", "295c-gmail-tasks-indicator",
    "295d-gmail-tasks-child-wires", "295e-gmail-tasks-actions", "142q-gmail-task-wires"]
    .map((name) => fs.readFileSync(`${__dirname}/../plugins/bob-ledger-tools/src/${name}.js`, "utf8")).join("\n");
  assert.doesNotMatch(source, /bobSpawn|requestUrl|\bfetch\(|setInterval|\.modify\(|\.process\(|\.create\(|freshnessEnsureMemo\(/);
});

test("unload drops the timer, the minute tick, the index and reads in flight", async (t) => {
  const note = "- [ ] #task Reply\n  - [[mail/2026/261107_lease]]";
  const pill = await pillOn(t, vectorNotes(note, ADA_WAITING)).settle();
  pill.vault.holdReads = true;
  pill.vault.edit("job.md", `${note}\n`);
  await pill.settle();
  pill.plugin.scheduleGmailTasksStatusBar();
  assert.notEqual(pill.plugin.gmailTasksTimer, null);
  pill.plugin.teardownGmailTasksIndicator();
  assert.equal(pill.plugin.gmailTasksTimer, null);
  assert.equal(pill.plugin.minuteTicks.size, 0);
  assert.equal(pill.plugin.gmailTasksIndex.size, 0);
  pill.vault.held.splice(0).forEach((release) => release());
  await pill.settle();
  pill.vault.emit("changed", pill.vault.file("job.md"));
  pill.plugin.scheduleGmailTasksStatusBar();
  assert.equal(pill.plugin.gmailTasksTimer, null);
  assert.equal(pill.plugin.gmailTasksIndex.size, 0);
});

test("the item mounts between the review footer and Keep, and a fault in it stops neither", () => {
  const order = [];
  const host = Object.create(LedgerToolsPlugin.prototype);
  host.setupFreshnessStatusBar = () => order.push("footer");
  host.setupGmailTasksIndicator = () => { order.push("gmail"); throw new Error("broken"); };
  host.setupKeepInboxIndicator = () => order.push("keep");
  host.setupAgentsStatusBar = () => order.push("agents");
  host.setupStatusBarItems();
  assert.deepEqual(order, ["footer", "gmail", "keep", "agents"]);
});

test("styles: never flexes, hides with no gap, and drops its one animation on request", () => {
  const css = fs.readFileSync(`${__dirname}/../plugins/bob-ledger-tools/styles.css`, "utf8");
  const start = css.indexOf(".bob-gmail-tasks {");
  const block = css.slice(start, css.indexOf("/* Period-note agent callouts", start));
  assert.match(block, /flex: 0 0 auto;/);
  assert.match(block, /\.bob-gmail-tasks-hidden \{\s*display: none !important;/);
  assert.match(block, /prefers-reduced-motion: reduce\) \{\s*\.bob-gmail-tasks-count\[data-fade\] \{\s*animation: none;/);
  assert.match(block, /forced-colors: active/);
  assert.match(block, /border-style: dashed;/);
  assert.doesNotMatch(block, /--bob-anatomy-glyph/);
});
