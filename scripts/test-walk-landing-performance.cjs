// Counts the work around one review-walk landing with five tabs open, in the
// real bob-ledger-tools and bob-navigation-hotkeys builds. Counts are steadier
// than times: each one below guards a fix that made the next note open at once.
"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createWalkLandingWorld } = require("./walk-landing-world.cjs");

const REPORTS = ["albums list", "areas list", "notebooks list", "projects list"];

test("an answer opens the next note before any repaint, with five tabs open", async (t) => {
  const world = await createWalkLandingWorld();
  t.after(() => world.close());
  const [walkTab] = world.leaves;
  // Longer than every report and repaint timer, and far under the report age.
  const settle = () => world.pass(4000);
  const reports = () => world.log.filter((item) => item.kind === "bob").map((item) => item.detail).sort();
  await settle();
  // A first visit to each tab loads whatever its card needs.
  for (const leaf of world.leaves) {
    world.show(leaf.view.file.path);
    await settle();
  }

  await t.test("a switch with nothing changed starts no bob process", async () => {
    for (const leaf of world.leaves) {
      world.log.length = 0;
      world.show(leaf.view.file.path);
      await settle();
      assert.deepEqual(reports(), [], leaf.view.file.path);
      assert.ok(world.count("card", "shown") > 0, "the shown card still repaints");
    }
  });

  await t.test("a report that comes back identical repaints nothing", async () => {
    world.log.length = 0;
    await Promise.all([world.edit("work.md", (text) => `${text}More prose.\n`), settle()]);
    assert.deepEqual(reports(), REPORTS, "one write reads each report once");
    const refetch = world.log.findIndex((item) => item.kind === "bob");
    assert.deepEqual(world.log.slice(refetch).filter((item) => item.kind === "card"), []);
  });

  // Land on the first due row, whose next row is in a note no tab shows.
  world.show("boat.md");
  await settle();
  assert.equal(await world.navigation.jumpToDueTask(1, { endpoint: "first" }), true);
  await settle();
  assert.equal(world.card("boat.md"), 2);
  assert.equal(world.card("garden.md"), 3);

  const walk = world.navigation.api.reviewWalk;
  const { editor } = walkTab.view;
  const origin = walk.capture(editor);
  const beforeLine = editor.getLine(editor.getCursor().line);
  const afterLine = beforeLine.replace("[*]", "[x]");
  assert.match(beforeLine, /Paint the hull/);
  world.log.length = 0;
  world.key("d");
  editor.setValue(editor.text.replace(beforeLine, afterLine));
  let answered = null;
  void walk.continue(origin, { kind: "complete", beforeLine, afterLine }).then((result) => { answered = result; });
  const opened = () => world.log.findIndex((item) => item.kind === "open");
  await world.pass(2000, () => opened() >= 0);
  const waiting = world.ledger.burstRefreshCoordinator.pendingLanes();
  const landing = world.log.slice(world.log.findIndex((item) => item.kind === "write"), opened() + 1);
  await settle();

  await t.test("no refresh lane runs between the answer's write and its landing", () => {
    assert.deepEqual(answered, { ok: true, advanced: true, stopped: false });
    assert.equal(landing[0].detail, "boat.md");
    assert.equal(landing.at(-1).detail, "garden.md");
    // Any lane would have come due by now: their timers are 100 ms or shorter.
    assert.ok(landing.at(-1).at - landing[0].at > 100);
    assert.deepEqual(landing.filter((item) => ["lane", "card", "bob"].includes(item.kind)), []);
  });

  await t.test("every queued lane runs after the landing", () => {
    const ran = new Set(world.log.slice(opened()).filter((item) => item.kind === "lane").map((item) => item.detail));
    assert.ok(waiting.length > 0, "the write queued lanes");
    assert.deepEqual(waiting.filter((lane) => !ran.has(lane)), []);
    assert.deepEqual(world.ledger.burstRefreshCoordinator.pendingLanes(), []);
  });

  await t.test("no card repaints in a hidden tab", () => {
    assert.ok(world.count("card", "shown") > 0);
    assert.equal(world.count("card", "hidden"), 0);
  });

  await t.test("project and area cards show the new counts", async () => {
    assert.equal(world.card("garden.md"), 2);
    assert.equal(walkTab.card, 2, "the area card on screen");
    void walkTab.openFile(world.notes.get("boat.md").file);
    await settle();
    assert.equal(world.card("boat.md"), 1);
    assert.equal(walkTab.card, 1, "the project card on screen");
    // An edit under a card that stays on screen: only the report's news can
    // repaint it.
    await Promise.all([world.edit("boat.md", (text) => text.replace("- [ ] #task Buy", "- [x] #task Buy")), settle()]);
    assert.equal(world.card("boat.md"), 0);
    assert.equal(walkTab.card, 0, "the project card on screen after an edit");
  });

  await t.test("the landing timer recorded both landings", () => {
    const [first, second, ...rest] = walk.timings();
    assert.deepEqual(rest, []);
    assert.equal(first.noteChanged, false);
    assert.equal(first.answerMs, null);
    assert.equal(second.noteChanged, true);
    assert.equal(second.openTabs, 5);
    assert.ok(second.answerMs <= second.openMs && second.openMs <= second.paintMs);
  });
});
