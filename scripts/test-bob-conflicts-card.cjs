// The Conflict Card's keys and what it sends to bob.
const assert = require("node:assert/strict");
const test = require("node:test");
const { fixture, helpers, page, scriptedBob, settle } = require("./bob-conflicts-harness.cjs");

const NOW = new Date("2026-12-22T15:00:00-05:00");
const REV = "5b0e7d2c9a1f4e63";

// Three lost tasks (two of them safe) and the competing edit.
function many() {
  const report = fixture("task");
  const [task] = report.items;
  const other = (id, title, more) => ({ ...task, id, title, path: `${id}.md`, ...more });
  report.items.push(other("c-2", "Second"), other("c-3", "Third", { bulk_safe: false }), { ...fixture("edit").items[0], id: "c-4" });
  report.counts = { ...report.counts, open: 4, tasks: 3, edits: 1 };
  return report;
}
const without = (report, ...ids) => {
  const items = report.items.filter(({ id }) => !ids.includes(id));
  return { ...report, items, revision: `rev-${items.length}`, counts: { ...report.counts, open: items.length } };
};
const answer = (more) => ({ ...fixture("answers/resolved"), label: "Restored it", files: [], ...more });

async function open(replies, target) {
  const bob = scriptedBob(...replies);
  const source = new helpers.ConflictSource({ run: bob.run, now: () => NOW, later: () => 0, cancel() {}, log() {} });
  await source.refresh();
  bob.calls.length = 0;
  const did = { saved: [], revealed: [], receipts: [], urls: [], closed: null };
  const plugin = {
    app: {}, source, now: () => NOW,
    save: async (paths) => { did.saved.push(paths); },
    reveal: async (item) => { did.revealed.push(item.path); return true; },
    receipt: (answer) => did.receipts.push(answer.label),
    openUrl: (url) => did.urls.push(url),
    cardClosed: (card) => { did.closed = card; },
  };
  const card = new helpers.ConflictCard(plugin, target);
  card.open();
  const press = async (key, more = {}) => {
    const event = { key, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...more };
    const kept = card.press(event);
    await settle();
    return kept === false;
  };
  await settle();
  const root = card.contentEl;
  const see = (cls) => root.querySelectorAll(`.${cls}`).map((el) => el.textContent);
  return { ...bob, ...did, did, card, plugin, source, press, root, see, text: () => root.textContent, highlighted: () => see("is-highlighted")[0] };
}

test("a lost task shows where it was, what is missing and who links to it", async () => {
  const { see, text, highlighted, root } = await open([fixture("task")]);
  assert.match(see("bob-conflicts-place")[0], /^shed › Ready · lost (today|yesterday|Dec \d+) \d\d:\d\d on mac$/);
  assert.deepEqual(see("bob-conflicts-row"), [
    "+- [ ] #task Oil the hinges ^oil-hinges", "+\t- Both doors", " - [ ] #task Paint the door ^paint-door← goes above this",
  ]);
  assert.match(text(), /Still linked from today/);
  assert.equal(highlighted(), "Restore task⏎");
  assert.equal(root.querySelector(".is-highlighted"), page.activeElement, "a screen reader hears the choice");
});

test("Enter restores with the list that was shown, then the next conflict is up", async () => {
  const start = many();
  const { calls, press, did, card, see, text } = await open([start, answer(), without(start, "c-000000000001")]);
  await press("Enter");
  assert.deepEqual(calls, [`resolve -i c-000000000001 -c restore -R ${REV}`, ""]);
  assert.deepEqual(did.saved, [["shed.md"]]);
  assert.equal(card.item().id, "c-2");
  assert.deepEqual(see("bob-conflicts-count"), ["1 of 3"]);
  assert.match(text(), /✓ Restored it/);
});

test("the last answer closes the card and hands over where to go", async () => {
  const { press, did } = await open([fixture("task"), answer(), fixture("undo")]);
  await press("Enter");
  assert.equal(did.closed.landing.receipt, "r-7c1f04a9d2be");
  assert.deepEqual(did.closed.landing.answered.map(({ path, line }) => [path, line]), [["garden.md", 5]]);
});

test("x leaves the note as it is, whatever bob calls that", async () => {
  for (const [name, key] of [["task", "keep"], ["edit", "keep"], ["queue", "dismiss"]]) {
    const { calls, press } = await open([fixture(name), answer(), fixture("zero")]);
    await press("x");
    assert.equal(calls[0], `resolve -i c-000000000001 -c ${key} -R ${REV}`, name);
  }
});

test("a restores the safe ones only, and says how many", async () => {
  const start = many();
  const { calls, press, did, card, text } = await open([start, answer(), without(start, "c-000000000001", "c-2")]);
  assert.match(text(), /a restore 2 missing/);
  await press("a");
  assert.equal(calls[0], `resolve -A -R ${REV}`);
  assert.deepEqual(did.saved, [["shed.md", "c-2.md"]]);
  assert.equal(card.item().id, "c-3");

  const edit = await open([fixture("edit")]);
  await edit.press("a");
  assert.deepEqual(edit.calls, []);
  assert.match(edit.text(), /without a look first/);
});

test("a competing edit keeps the note by default, and the other version is previewed first", async () => {
  const { calls, press, highlighted, see, text, did } = await open([
    fixture("edit"), fixture("answers/preview"), answer(), fixture("undo"),
  ]);
  assert.equal(highlighted(), "Keep what is there⏎");
  assert.deepEqual(see("bob-conflicts-row"), [
    "−- [ ] #task Order peat pots [priority:: high] ^order-seed-trays",
    "+- [ ] #task Order ten seed trays [priority:: high] ^order-seed-trays", " \t- Two sizes",
  ]);
  await press("Tab");
  assert.equal(calls[0], `resolve -i c-000000000001 -c restore -R ${REV} -d`);
  assert.equal(highlighted(), "Use the other version⏎");
  assert.match(text(), /Changes garden\.md/);
  assert.equal(did.closed, null);
  await press("Enter");
  assert.equal(calls[1], `resolve -i c-000000000001 -c restore -R ${REV}`);
  assert.ok(did.closed.landing);
});

test("clicking a choice that takes something out only previews it", async () => {
  const { calls, root, see } = await open([fixture("deletion"), fixture("answers/preview"), answer(), fixture("undo")]);
  const button = () => root.querySelectorAll(".bob-conflicts-action").find((el) => el.textContent.startsWith("Delete it"));
  button().click();
  button().click(); // Still loading, so this asks for nothing new.
  await settle();
  assert.deepEqual(calls, [`resolve -i c-000000000001 -c delete -R ${REV} -d`]);
  assert.match(see("bob-conflicts-warning")[0], /u takes it back/);
  button().click();
  await settle();
  assert.equal(calls[1], `resolve -i c-000000000001 -c delete -R ${REV}`);
});

test("a preview belongs to one list, so a new list asks for a new one", async () => {
  const later = { ...fixture("edit"), revision: "newer" };
  const { calls, press, source, highlighted } = await open([
    fixture("edit"), fixture("answers/preview"), later, fixture("answers/preview"),
  ]);
  await press("Tab");
  await source.refresh();
  await settle();
  assert.equal(highlighted(), "Use the other version⏎");
  assert.equal(calls.at(-1), "resolve -i c-000000000001 -c restore -R newer -d");
});

test("a stale list is read again, the card stays, and nothing is repeated", async () => {
  const { calls, press, did, see, card } = await open([
    fixture("task"), { ...fixture("answers/stale"), exit: 3 }, { ...fixture("task"), revision: "newer" },
  ]);
  await press("Enter");
  assert.deepEqual(calls, [`resolve -i c-000000000001 -c restore -R ${REV}`, ""]);
  assert.equal(did.closed, null);
  assert.deepEqual(see("bob-conflicts-message"), ["The list has changed since you saw it; look at it again."]);
  assert.equal(card.list().revision, "newer");
});

test("held keys and second presses never answer", async () => {
  let release;
  const slow = () => new Promise((resolve) => { release = () => resolve(without(many(), "c-000000000001")); });
  const { calls, press, card } = await open([many(), answer(), slow]);
  assert.equal(await press("Enter", { repeat: true }), true);
  assert.deepEqual(calls, []);
  await press("Enter");
  assert.equal(card.busy, true, "the list is still being read");
  for (const key of ["Enter", "x", "a", "u", "j"]) await press(key);
  assert.equal(calls.length, 2);
  release();
  await settle();
  assert.deepEqual([card.busy, card.item().id], [false, "c-2"]);
});

test("a conflict that closes by itself does not take the Enter meant for it", async () => {
  const { calls, press, source, card, text } = await open([many(), without(many(), "c-000000000001"), answer()]);
  await source.refresh();
  await settle();
  assert.equal(card.item().id, "c-2");
  assert.match(text(), /closed by itself/);
  await press("Enter");
  assert.equal(calls.length, 1);
  card.quietUntil = 0;
  await press("Enter");
  assert.match(calls[1], /^resolve -i c-2 /);
});

test("j and k move, and the note behind the card follows once", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { press, card, did } = await open([many()]);
  t.mock.timers.tick(1);
  await settle();
  for (const key of ["j", "ArrowDown", "j"]) await press(key);
  assert.equal(card.item().id, "c-4");
  t.mock.timers.tick(200);
  await settle();
  assert.deepEqual(did.revealed, ["shed.md", "garden.md"]);
  await press("j");
  assert.equal(card.at, 0, "the list goes around");
  await press("k");
  assert.equal(card.at, 3);
});

test("it opens on the first, the last, or a named conflict", async () => {
  assert.equal((await open([many()], { which: "last" })).card.item().id, "c-4");
  assert.equal((await open([many()], { id: "c-3" })).card.item().id, "c-3");
  const gone = await open([many()], { id: "c-9" });
  assert.equal(gone.card.at, 0);
  assert.match(gone.text(), /no longer open/);
});

test("u takes the last answer back and shows the conflict again", async () => {
  const { calls, press, card, text, did } = await open([fixture("undo"), fixture("answers/undone"), fixture("edit")]);
  assert.match(text(), /No conflicts.*Last answer: Used the other version/);
  await press("u");
  assert.deepEqual(calls, ["undo -r r-7c1f04a9d2be", ""]);
  assert.deepEqual(did.saved, [null], "any open note may be the one");
  assert.equal(card.item().title, "Order peat pots");
  assert.match(text(), /✓ Undid: /);
});

test("r lists what was removed, and restores with that list's revision", async () => {
  const removed = { ...fixture("removed"), revision: "with-removed" };
  const { calls, press, highlighted, see, text, did } = await open([
    fixture("task"), removed, answer(), fixture("task"), { ...removed, removed: [] },
  ]);
  await press("r");
  assert.deepEqual([calls[0], see("bob-conflicts-heading")[0], highlighted()], ["-r", "Recently removed", "Restore task⏎"]);
  assert.match(see("bob-conflicts-place")[0], /^shed › Ready · removed /);
  await press("x");
  assert.match(text(), /already left out/);
  await press("Enter");
  assert.equal(calls[1], "resolve -i c-000000000002 -c restore -R with-removed");
  assert.equal(see("bob-conflicts-heading")[0], "⚠\uFE0E Conflicts", "with none left, the open ones are back");
  assert.equal(did.closed, null);
});

test("Esc, q and Ctrl+[ back out one layer", async () => {
  for (const [key, more] of [["Escape"], ["q"], ["[", { ctrlKey: true }]]) {
    const { press, card, did } = await open([fixture("task"), fixture("removed")]);
    await press("r");
    await press("e");
    assert.ok(card.compare);
    await press(key, more);
    assert.deepEqual([card.compare, card.mode], [null, "removed"]);
    await press(key, more);
    assert.deepEqual([card.mode, did.closed], ["open", null]);
    await press(key, { ...more, repeat: true });
    assert.equal(did.closed, null);
    await press(key, more);
    assert.equal(did.closed, card);
  }
  const { card, did } = await open([fixture("task")]);
  const event = { key: "Escape", preventDefault() { this.defaultPrevented = true; } };
  assert.equal(card.onEscapeKey(event), false);
  assert.equal(did.closed, card);
});

test("a stopped sync shows the runbook, answers nothing and cannot be dismissed", async () => {
  const halted = { ...many(), undo: fixture("undo").undo, sync: fixture("halted").sync };
  const { calls, press, see, text, highlighted, did } = await open([halted]);
  assert.equal(see("bob-conflicts-heading")[0], "⚠\uFE0E Sync stopped");
  assert.match(text(), /interrupted twice/);
  assert.deepEqual(see("bob-conflicts-action"), ["Check again⏎", "Open the runbookTab"]);
  for (const key of ["x", "a", "u"]) {
    await press(key);
    assert.match(text(), /Sync has to run again before/);
  }
  assert.deepEqual(calls, []);
  await press("Enter");
  assert.deepEqual(calls, [""]);
  await press("Tab");
  assert.equal(highlighted(), "Open the runbook⏎");
  await press("Enter");
  assert.deepEqual(did.urls, ["https://bobs-org.github.io/vault-git-sync/#halted-sync"]);
});

test("bob's warning about an agent stands beside the choice", async () => {
  const report = fixture("task");
  report.items[0].choices[0].warning = "Asks an agent to do it again";
  report.items[0].default = "keep";
  const { press, highlighted, see } = await open([report]);
  assert.deepEqual([highlighted(), see("bob-conflicts-warning")], ["Leave it out⏎", []]);
  await press("Tab");
  assert.deepEqual([highlighted(), see("bob-conflicts-warning")], ["Restore task⏎", ["Asks an agent to do it again."]]);
});

test("a failing bob is named, and the old list stays readable", async () => {
  const { source, text, see } = await open([fixture("task"), { ok: false, code: "timeout", message: "Bob took too long to answer." }]);
  await source.refresh();
  assert.match(see("bob-conflicts-stale")[0], /^Bob took too long to answer\. This list is from today \d\d:\d\d\.$/);
  assert.match(text(), /Oil the hinges/);
  const blind = await open([fixture("error"), fixture("task")]);
  assert.equal(blind.highlighted(), "Try again⏎");
  await blind.press("Enter");
  assert.equal(blind.highlighted(), "Restore task⏎");
});

test("an answer that lands after the card closed still says how it went", async () => {
  let release;
  const { press, did } = await open([fixture("task"), () => new Promise((resolve) => { release = () => resolve(answer()); }), fixture("undo")]);
  await press("Enter");
  await press("Escape");
  assert.equal(did.closed.landing, null);
  release();
  await settle();
  assert.deepEqual(did.receipts, ["Restored it"]);
});

test("a note that cannot be saved stops the answer", async () => {
  const { calls, plugin, press, text } = await open([fixture("task")]);
  plugin.save = async () => { throw new Error("disk full"); };
  await press("Enter");
  assert.deepEqual(calls, []);
  assert.match(text(), /could not be saved, so nothing was sent/);
});

test("e shows both files as plain text, at the place", async () => {
  const { press, plugin, card, see, root, calls } = await open([fixture("edit")]);
  const now = "# Garden\n\n## Next & In Progress\n\n- [ ] #task Order peat pots [priority:: high] ^order-seed-trays\n\t- Two sizes\n<script>x</script>\n";
  const files = { "garden.md": now, [fixture("edit").items[0].copy]: now.replace("peat pots", "ten seed trays") };
  plugin.app = { vault: { adapter: { exists: async (at) => at in files, readBinary: async (at) => Buffer.from(files[at]) } } };
  await press("e");
  assert.deepEqual(see("bob-conflicts-pane-title").map((title) => title.split(" · ")[0]), ["In the vault now", "Set aside"]);
  assert.deepEqual(see("bob-conflicts-pane-place").map((text) => text.split("\n")[0]), [
    "- [ ] #task Order peat pots [priority:: high] ^order-seed-trays",
    "- [ ] #task Order ten seed trays [priority:: high] ^order-seed-trays",
  ]);
  assert.match(root.querySelector(".bob-conflicts-pane-text").textContent, /<script>x<\/script>/);
  await press("x");
  await press("Enter");
  assert.deepEqual(calls, [], "the choices are out of sight, so they wait");
  await press("e");
  assert.equal(card.compare, null);

  const lone = await open([fixture("task")]);
  await lone.press("e");
  assert.deepEqual(lone.see("bob-conflicts-pane-title"), ["Set aside"]);
  assert.match(lone.see("bob-conflicts-command")[0], /^git -C .* cat-file blob /);
});

test("long blocks are cut, and links are named briefly", () => {
  const rows = Array.from({ length: 1000 }, (_, at) => ({ mark: "+", text: `line ${at}`, spans: [] }));
  const { rows: drawn, more } = helpers.conflictsDrawnRows(rows);
  assert.deepEqual([drawn.length, more], [300, 700]);
  const links = (...linkedFrom) => helpers.conflictsLinks({ linkedFrom }, NOW);
  assert.equal(links("2026/20261222.md"), "Still linked from today's Pomodoros");
  assert.equal(links("a.md", "x/b.md"), "Still linked from a and b");
  assert.equal(links("a.md", "b.md", "c.md", "d.md", "e.md"), "Still linked from a, b, c and 2 more");
});
