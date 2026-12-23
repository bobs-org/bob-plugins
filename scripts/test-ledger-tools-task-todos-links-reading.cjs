// TODO pills on task links, chips and Tasks query rows in rendered views
// (bob-cli-13p.5, docs/task-todo-marks.md "On links and query rows").
const assert = require("node:assert/strict");
const test = require("node:test");
const { makeVaultPlugin } = require("./task-todos-harness.cjs");
const { dom } = require("./task-todos-dom.cjs");

const TARGET = [
  "- [ ] #task Pick a **host** #agent [created:: 2026-12-21] ^pick",
  "\t- TODO: name it",
  "\t- TODO: price it",
  "- [ ] #task Nothing open ^none",
  "- [x] #task Closed ^shut",
  "\t- TODO: late",
  "- [ ] #task No ID here",
  "\t- [ ] TODO: one",
  "- [ ] #task Same words",
  "\t- TODO: a",
  "- [ ] #task Same words",
].join("\n");

function page(notes = {}) {
  const env = makeVaultPlugin({ "dir/t.md": TARGET, "note.md": "", ...notes });
  const { doc, h } = dom();
  env.plugin.documents.push(doc);
  const process = (el, sourcePath = "note.md") => {
    const ctx = { sourcePath, getSectionInfo: () => null };
    for (const { run } of [...env.plugin.processors].sort((a, b) => a.order - b.order)) run(el, ctx);
    return el;
  };
  const link = (href, text = href, extra = {}) =>
    h("a", { class: "internal-link", "data-href": href, href, ...extra }, text);
  return { ...env, doc, h, link, process, body: doc.body };
}

const pills = (root) => root.querySelectorAll(".bob-todo-pill").map((pill) => pill.textContent);

test("rendered links get the count once their note is in, and lose it with the last TODO", async () => {
  const { h, link, process, body, vault, open } = page();
  const paragraph = h("p", {}, "See ", link("t#^pick"), ", ", link("dir/t.md#^pick", "it"), " and ",
    link("t#^none"), link("t#^shut"), link("t#^gone"), link("nowhere#^pick"), link("t"), ".");
  body.appendChild(paragraph);
  process(paragraph);
  assert.deepEqual(pills(body), [], "unknown shows nothing");
  await vault.settle();
  assert.equal(paragraph.textContent, "See t#^pickTODO 2, itTODO 2 and t#^nonet#^shutt#^gonenowhere#^pickt.");
  assert.deepEqual(vault.reads, ["dir/t.md"]);
  const [pill] = body.querySelectorAll(".bob-todo-pill");
  assert.ok(pill.classes.includes("is-link"));
  assert.equal(pill.getAttribute("aria-label"), null);
  assert.match(pill.getAttribute("data-bob-todo-tip"), /TODO: name it/);

  const target = open("dir/t.md");
  target.edit("TODO: name", "done", 5);
  await vault.settle();
  assert.deepEqual(pills(body), ["TODO 1", "TODO 1"]);
  target.edit("TODO: price", "done", 5);
  await vault.settle();
  assert.deepEqual(pills(body), []);
  assert.deepEqual(vault.reads, ["dir/t.md"]);
});

test("same-note links resolve against the rendered note", async () => {
  const { h, link, process, body, vault } = page({ "self.md": "- [ ] #task Here ^here\n\t- TODO: x" });
  body.appendChild(process(h("p", {}, link("#^here")), "self.md"));
  await vault.settle();
  assert.deepEqual(pills(body), ["TODO 1"]);
});

test("a section Obsidian took off the page is repainted while it is away", async () => {
  const { h, link, process, body, vault } = page();
  const section = h("div", {}, h("p", {}, link("t#^pick")));
  body.appendChild(process(section));
  await vault.settle();
  assert.deepEqual(pills(section), ["TODO 2"]);
  section.remove();
  vault.save("dir/t.md", TARGET.replace("TODO: name it", "named"));
  await vault.settle();
  assert.deepEqual(pills(section), ["TODO 1"]);
});

test("the pill follows the robots and precedes every later mark", async () => {
  const { h, link, process, body, vault, plugin } = page();
  const anchor = link("t#^pick");
  const robot = h("span", { class: "bob-task-link-agent" });
  const chip = h("span", { class: "bob-off-clock-link-chip" }, "2h");
  const paragraph = h("p", {}, anchor, robot, chip, " after");
  body.appendChild(process(paragraph));
  await vault.settle();
  plugin.sweepTaskTodoLinksReading();
  const order = paragraph.childNodes.map((node) => (node.nodeType === 3 ? node.nodeValue : node.classes[0]));
  assert.deepEqual(order, ["internal-link", "bob-task-link-agent", "bob-todo-pill", "bob-off-clock-link-chip", " after"]);
});

test("ledger and Sub-projects rows qualify, managed rows and embeds do not", async () => {
  const { h, link, process, body, vault, plugin } = page({ "2026/20261221.md": "" });
  const row = (label, ...rest) => h("li", {}, h("strong", {}, label), " ", ...rest);
  const ledgerLink = link("t#^pick");
  const ledger = h("ul", {}, h("li", { "data-task": "" }, h("input", {}), "(0900-0930)",
    h("ul", {}, h("li", {}, ledgerLink))));
  body.appendChild(h("h2", {}, "Pomodoros"));
  body.appendChild(ledger);
  process(ledger, "2026/20261221.md");
  const managed = h("ul", {}, row("DEPENDS ON:", link("t#^pick")), row("Sub-projects:", link("t#^pick")));
  body.appendChild(process(managed));
  const embed = h("p", {}, h("span", { class: "internal-embed", src: "t#^pick" }, "t"));
  body.appendChild(process(embed));
  await vault.settle();
  assert.equal(plugin.taskLinkMarkReadingIsLedgerRow(ledgerLink, "2026/20261221.md"), true, "a row without a ring");
  assert.deepEqual(pills(ledger), ["TODO 2"]);
  assert.deepEqual(managed.children.map((li) => pills(li)), [[], ["TODO 2"]]);
  assert.deepEqual(pills(embed), []);
});

test("a rendered chip is repainted in place when its count changes", async () => {
  const { h, body, plugin, vault } = page();
  const chip = h("span", { class: "bob-dep-chip", title: "Pick · Todo", "aria-label": "Dependency Pick (Todo)" }, "Pick");
  body.appendChild(chip);
  const model = { linktext: "t#^pick", path: "dir/t.md", blockId: "pick" };
  plugin.taskTodoTrackChip(chip, model, "note.md");
  assert.ok(chip.getAttribute("data-bob-task-todo-chip"), "the chip remembers its task");
  plugin.taskTodoFind("dir/t.md", { blockId: "pick" });
  await vault.settle();
  assert.equal(chip.textContent, "PickTODO 2");
  assert.equal(chip.getAttribute("aria-label"), "Dependency Pick (Todo); 2 TODOs");
  vault.save("dir/t.md", TARGET.replaceAll("TODO:", "done:"));
  await vault.settle();
  assert.equal(chip.textContent, "Pick");
  assert.equal(chip.getAttribute("aria-label"), "Dependency Pick (Todo)");
});

// A row as Tasks 8.7 builds it: the description is rendered first, then joins
// its row, and `data-task` is set when the row is finished.
function queryRow({ h, process, body }, list, description, id, sourcePath = "dir/t.md") {
  const inner = h("span", {}, ...description);
  process(inner, sourcePath);
  const li = h("li", { class: "task-list-item plugin-tasks-list-item" },
    h("input", { type: "checkbox" }),
    h("span", { class: "tasks-list-text" },
      h("span", { class: "task-description" }, inner),
      ...(id ? [h("span", { class: "task-block-link" }, h("span", {}, ` ^${id}`))] : [])));
  list.appendChild(li);
  li.setAttribute("data-task", "");
  return li;
}

function queryPage(notes) {
  const env = page(notes);
  const list = env.h("ul", { class: "contains-task-list plugin-tasks-query-result" });
  env.body.appendChild(list);
  const tag = (text) => env.h("a", { class: "tag" }, text);
  const pick = () => [tag("#task"), " Pick a ", env.h("strong", {}, "host"), " ", tag("#agent")];
  return { ...env, list, tag, pick };
}

test("query rows show the task-line pill, found by block ID", async () => {
  const env = queryPage();
  const { list, tag, pick, vault } = env;
  const row = queryRow(env, list, pick(), "pick");
  const none = queryRow(env, list, [tag("#task"), " Nothing open"], "none");
  const shut = queryRow(env, list, [tag("#task"), " Closed"], "shut");
  const gone = queryRow(env, list, [tag("#task"), " Pick a host"], "gone");
  await vault.settle();
  assert.deepEqual([row, none, shut, gone].map(pills), [["⚠ TODO 2"], [], [], []]);
  const [pill] = row.querySelectorAll(".bob-todo-pill");
  assert.deepEqual(pill.classes, ["bob-todo-pill", "is-armed"]);
  assert.equal(pill.previousSibling.textContent, "host", "after the title, before the tags");
  assert.deepEqual(vault.reads, ["dir/t.md"]);

  pill.fire("click", {});
  assert.deepEqual(vault.opened, [["dir/t.md", "", false, { eState: { line: 1 } }]]);

  vault.save("dir/t.md", `# Moved\n\n${TARGET.replace("TODO: name it", "named")}`);
  await vault.settle();
  assert.deepEqual(pills(row), ["⚠ TODO 1"]);
  row.querySelectorAll(".bob-todo-pill")[0].fire("click", { ctrlKey: true });
  assert.deepEqual(vault.opened[1], ["dir/t.md", "", true, { eState: { line: 4 } }]);
});

test("a row without an ID needs one task with exactly its words", async () => {
  const env = queryPage();
  const { list, tag, vault } = env;
  const row = queryRow(env, list, [tag("#task"), " No ID here"]);
  const twice = queryRow(env, list, [tag("#task"), " Same words"]);
  const part = queryRow(env, list, [tag("#task"), " No ID"]);
  const more = queryRow(env, list, [tag("#task"), " No ID here either"]);
  const stale = queryRow(env, list, [tag("#task"), " Pick a host"]);
  await vault.settle();
  assert.deepEqual([row, twice, part, more, stale].map(pills), [["TODO 1"], [], [], [], []]);
  // The row outlives its words: Tasks has not drawn the renamed task yet.
  vault.save("dir/t.md", TARGET.replace("No ID here", "Renamed"));
  await vault.settle();
  assert.deepEqual(pills(row), []);
});

test("links inside a query row get their own pill, beside the row's", async () => {
  const env = queryPage({ "own.md": "- [ ] #task Do [[t#^pick]] ^do\n\t- TODO: x" });
  const row = queryRow(env, env.list, [env.tag("#task"), " Do ", env.link("t#^pick")], "do", "own.md");
  await env.vault.settle();
  assert.deepEqual(pills(row), ["TODO 2", "TODO 1"]);
  assert.deepEqual(row.querySelectorAll(".bob-todo-pill").map((pill) => pill.classes.includes("is-link")), [true, false]);
  env.plugin.sweepTaskTodoLinksReading();
  assert.deepEqual(pills(row), ["TODO 2", "TODO 1"]);
});

test("a task row outside a query keeps to the pill of its own note", async () => {
  const env = queryPage();
  const plain = env.h("ul", { class: "contains-task-list" });
  env.body.appendChild(plain);
  const row = queryRow(env, plain, env.pick(), "pick");
  await env.vault.settle();
  assert.deepEqual(pills(row), []);
});

test("turning the marks off or unloading takes every pill away", async () => {
  const env = queryPage();
  const { h, link, process, body, list, pick, plugin, vault } = env;
  body.appendChild(process(h("p", {}, link("t#^pick"))));
  queryRow(env, list, pick(), "pick");
  await vault.settle();
  assert.deepEqual(pills(body), ["⚠ TODO 2", "TODO 2"]);
  await plugin.toggleTaskTodoMarks();
  assert.deepEqual(pills(body), []);
  await plugin.toggleTaskTodoMarks();
  assert.deepEqual(pills(body), ["⚠ TODO 2", "TODO 2"]);
  for (const cleanup of plugin.cleanups) cleanup();
  assert.deepEqual(pills(body), []);
  assert.deepEqual(vault.jobs, [], "no timer outlives the plugin");
});
