// The snooze pill on today's day card (docs/snooze-marks.md in bob-cli, "Plan
// chip"): the plan chip's words beside TODAY, on today's card only, painted by
// real Live Preview and Reading mounts over the real snoozed cache.
const assert = require("node:assert/strict");
const test = require("node:test");
const {
  LedgerToolsPlugin, H, DAY, WEEK, world, livePane, readingSections, flush, el,
} = require("./day-card-title-harness.cjs");

const YESTERDAY = "2026/20261119.md";
const NOON = new Date(2026, 10, 20, 12, 0);
const at = (hhmm) => new Date(2026, 10, 20, Math.floor(hhmm / 100), hhmm % 100);
const PILL = ".bob-day-card-snooze";

test.afterEach(() => {
  H.propertyCardTitleSlotReleaseAll?.();
  H.propertyCardTitleReleaseAll?.();
});

const task = (blockId, symbol = "*") => ({
  path: "jobs.md", lineNumber: 0, description: blockId, tags: ["#task"], blockLink: ` ^${blockId}`,
  originalMarkdown: `- [${symbol}] #task ${blockId} ^${blockId}`,
  status: { type: "TODO", symbol, name: symbol === "?" ? "Blocked" : "Next" },
  isBlocked: () => symbol === "?",
});

// `rows` is the note's `## Snoozed`, as [time, block id] pairs.
const dailyText = (rows, links = []) => [
  "## Pomodoros", "", "- [ ] () — FOCUS", ...links.map((id) => `    - [[jobs#^${id}]]`), "",
  ...(rows.length ? ["## Snoozed", ...rows.map(([time, id]) => `- **${time}** [[jobs#^${id}]]`)] : []), "",
].join("\n");

async function snoozeWorld(t, { now = NOON, tasks = [], fields = {}, paths = [DAY] } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now });
  const w = await world(paths, { [DAY]: { intentions: ["Ship"] }, ...fields });
  w.seed("jobs.md", {}, "Jobs.\n");
  w.tasksApi = { getTasks: () => tasks, getState: () => "Warm" };
  w.app.plugins = { plugins: { "obsidian-tasks-plugin": w.tasksApi } };
  w.app.workspace.trigger = () => {};
  const { plugin } = w;
  // Only the caches and the cards run here: no other surface is mounted.
  for (const name of ["schedulePlanBlockRerender", "scheduleFreshnessStatusBar", "scheduleFreshnessMarksRefresh",
    "scheduleLiveWidgetRefresh", "scheduleSnoozeMarksRefresh", "pomodoroThemeCacheTodayLedger", "snoozeWakeTick"]) plugin[name] = () => {};
  w.daily = DAY;
  plugin.currentTodayDailyPath = () => w.daily;
  w.jumps = [];
  plugin.jumpToSnoozedSection = async (path) => { w.jumps.push(path); };
  // What the daily note's own read would load.
  w.load = (rows, links) => {
    const text = dailyText(rows, links);
    plugin.rebuildTodayCache(text, DAY, new Date());
    plugin.rebuildSnoozedCache(text, DAY, new Date(), { zone: "UTC" });
    w.meter = H.planBlockModel({
      content: text, tasks, today: new Date(), sourcePath: DAY,
      ...plugin.snoozedPlanDataForRender(tasks, text, DAY, new Date()),
    }).snoozedMeter;
  };
  return w;
}

async function mountLive(w, path = DAY) {
  const pane = livePane(w.doc, w, path);
  w.plugin.buildIntentionCardDecorations(pane.view);
  await flush();
  pane.card = pane.sizer.querySelector(".bob-intention-card");
  assert.ok(pane.card, "the card is mounted");
  pane.pill = () => pane.card.querySelector(PILL);
  return pane;
}

// The pill as someone sees it, checked against the plan block's own meter.
function face(w, pill) {
  assert.equal(pill.tagName, "BUTTON");
  assert.equal(pill.getAttribute("type"), "button");
  const [glyph, text, ...rest] = pill.children;
  assert.equal(rest.length, 0);
  assert.equal(glyph.className, "bob-snooze-plan-glyph");
  assert.equal(glyph.getAttribute("aria-hidden"), "true");
  assert.equal(`⏰ ${text.textContent}`, w.meter.text, "the chip's text");
  assert.equal(pill.getAttribute("title"), w.meter.tooltip, "the chip's tooltip");
  assert.equal(pill.getAttribute("aria-label"), w.meter.tooltip);
  assert.equal(pill.classList.contains("is-due"), w.meter.tone === "amber");
  return { text: text.textContent, due: pill.classList.contains("is-due"), label: pill.getAttribute("aria-label") };
}

test("today's card shows the chip's words right after TODAY", async (t) => {
  const w = await snoozeWorld(t, { now: at(1400), tasks: [task("later"), task("soon"), task("held", "?")] });
  w.load([["1530", "later"]], ["ready"]);
  const { card, pill } = await mountLive(w);
  const row = card.querySelector(".bob-property-card-title-row");
  assert.equal(pill().parentNode, row);
  assert.equal(row.children.at(-1), pill());
  assert.equal(row.children.at(-2).textContent, "TODAY");
  assert.deepEqual(face(w, pill()), {
    text: "1 · 15:30", due: false, label: "1 snoozed · next wakes 15:30 · not counted in TODAY · 1/2 when all wake",
  });

  w.load([["1530", "later"], ["1330", "soon"], ["1600", "held"]]);
  w.plugin.rerenderPlanBlocks();
  assert.deepEqual(face(w, pill()), {
    text: "3 · 13:30", due: true,
    label: "3 snoozed · 1 due · 1 blocked · next wakes 13:30 · not counted in TODAY · 0/2 when all wake",
  });

  // Nothing left to wake: only the alarm and the count, and no amber.
  w.load([["1600", "held"]]);
  w.plugin.rerenderPlanBlocks();
  const blocked = face(w, pill());
  assert.deepEqual([blocked.text, blocked.due], ["1", false]);
});

test("an update keeps the card, the button, and its one listener", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later"), task("other")] });
  w.load([["1530", "later"]]);
  const pane = await mountLive(w);
  const { card } = pane;
  const button = pane.pill();
  const listeners = () => [...button.listeners].map(([type, list]) => [type, list.length]);
  const before = listeners();
  const inserts = w.doc.inserts;
  w.plugin.rerenderPlanBlocks();
  assert.equal(w.doc.inserts, inserts, "an unchanged meter touches nothing");

  w.load([["1700", "later"]]);
  w.plugin.rerenderPlanBlocks();
  assert.equal(face(w, button).text, "1 · 17:00", "the same row at a new time");

  // Only the words change: one more task in TODAY moves the wake forecast.
  w.load([["1700", "later"]], ["other"]);
  w.plugin.rerenderPlanBlocks();
  const next = face(w, button);
  assert.equal(next.text, "1 · 17:00");
  assert.match(next.label, /1\/2 when all wake$/);

  w.plugin.buildIntentionCardDecorations(pane.view);
  await flush();
  assert.equal(pane.sizer.querySelector(".bob-intention-card"), card, "a tick never rebuilds the card");
  assert.equal(pane.pill(), button);
  assert.deepEqual(listeners(), before);
  assert.deepEqual(w.app.workspace.leaves[0].view.previewMode.renderer.headers, 0);
});

test("the pill leaves with the queue and never leaves a placeholder", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later")] });
  const pane = await mountLive(w);
  assert.equal(pane.pill(), null, "no cache has loaded yet");
  // The card came first: the queue's own repaint adds the pill, with no plan
  // block in the note.
  assert.equal(w.plugin.planBlockViews, undefined);
  w.load([["1530", "later"]]);
  w.plugin.rerenderPlanBlocks();
  assert.equal(face(w, pane.pill()).text, "1 · 15:30");
  w.load([]);
  w.plugin.rerenderPlanBlocks();
  assert.equal(pane.pill(), null);
  w.load([["1530", "later"]]);
  w.plugin.rerenderPlanBlocks();
  assert.ok(pane.pill());
  // Tasks is reloading: unknown is not zero, and not the old count either.
  w.tasksApi.getState = () => "Initializing";
  w.tasksApi.getTasks = () => null;
  w.plugin.rerenderPlanBlocks();
  assert.equal(pane.pill(), null);
});

test("only today's day card has it", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later")], paths: [DAY, WEEK, YESTERDAY] });
  w.load([["1530", "later"]]);
  for (const path of [WEEK, YESTERDAY]) assert.equal((await mountLive(w, path)).pill(), null, path);
  const today = await mountLive(w);
  assert.ok(today.pill());
  w.plugin.rerenderPlanBlocks();
  assert.equal(w.doc.body.querySelectorAll(PILL).length, 1);
  // The meter is only worked out for today's card.
  let reads = 0;
  const { plugin } = w;
  plugin.snoozedPlanDataForRender = (...args) => { reads += 1; return LedgerToolsPlugin.prototype.snoozedPlanDataForRender.apply(plugin, args); };
  plugin.rerenderPlanBlocks();
  assert.equal(reads, 1);
  plugin.intentionCardSlotRelease(today.scope);
  plugin.rerenderPlanBlocks();
  assert.equal(reads, 1);
});

test("midnight takes the pill off whichever half turns first", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later")] });
  w.load([["1530", "later"]]);
  const pane = await mountLive(w);
  assert.ok(pane.pill());
  // The day has turned, but this card still says TODAY.
  t.mock.timers.setTime(new Date(2026, 10, 21, 0, 0, 30).getTime());
  w.daily = "2026/20261121.md";
  w.plugin.rerenderPlanBlocks();
  assert.equal(pane.card.getAttribute("data-intention-state"), "current");
  assert.equal(pane.pill(), null);
  // The card has turned, but today's path has not.
  w.daily = DAY;
  t.mock.timers.setTime(at(2359).getTime());
  w.plugin.rerenderPlanBlocks();
  assert.ok(pane.pill());
  pane.card.setAttribute("data-intention-state", "past");
  w.plugin.rerenderPlanBlocks();
  assert.equal(pane.pill(), null);
});

test("the pill uses the text its rows came from, never a second read", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later")] });
  w.load([["1530", "later"]]);
  const pane = await mountLive(w);
  const read = w.app.vault.read;
  w.app.vault.read = w.app.vault.cachedRead = () => { throw new Error("no second read"); };
  let seen = null;
  const { plugin } = w;
  plugin.planBudgetOffClockPredicate = (path, content) => { seen = [path, content]; return () => false; };
  w.disk.set(DAY, "the note has moved on");
  plugin.rerenderPlanBlocks();
  assert.deepEqual(seen, [DAY, dailyText([["1530", "later"]])]);
  assert.ok(pane.pill());
  w.app.vault.read = read;

  // A read that comes back late never replaces a newer one, pill included.
  const reads = [];
  plugin.readPlanBlockContent = () => new Promise((resolve) => { reads.push(resolve); });
  const slow = plugin.refreshSnoozedCacheFromDaily(new Date());
  const fast = plugin.refreshSnoozedCacheFromDaily(new Date());
  reads[1](dailyText([["1700", "later"]]));
  await fast;
  reads[0](dailyText([["1300", "later"]]));
  assert.equal(await slow, false);
  plugin.rerenderPlanBlocks();
  assert.equal(pane.pill().children[1].textContent, "1 · 17:00");
});

test("a click jumps once, and a press keeps the editor's caret", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later")] });
  w.load([["1530", "later"]]);
  const { card, pill } = await mountLive(w);
  let bubbled = 0;
  card.addEventListener("click", () => { bubbled += 1; });
  assert.equal(pill().fire("mousedown").defaultPrevented, true);
  assert.deepEqual(w.jumps, []);
  const click = pill().fire("click");
  assert.deepEqual([click.defaultPrevented, click.stopped, bubbled], [true, true, 0]);
  assert.deepEqual(w.jumps, [DAY]);
  // A browser turns Enter and Space on a button into that click. A key handler
  // of our own would jump twice.
  for (const key of ["Enter", " "]) assert.equal(pill().fire("keydown", { key }).defaultPrevented, false);
  assert.deepEqual(w.jumps, [DAY]);
});

test("Reading has it too, and a parked header stays current", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later")] });
  w.load([["1530", "later"]]);
  const pane = livePane(w.doc, w, DAY, { mode: "reading" });
  const card = w.plugin.paintIntentionCardReading(readingSections(w.doc, pane).h1Section, DAY);
  assert.equal(face(w, card.querySelector(PILL)).text, "1 · 15:30");
  // Reading detaches its header while someone scrolls, card and all.
  pane.previewSizer.removeChild(pane.header);
  assert.equal(w.doc.body.querySelectorAll(PILL).length, 0);
  w.load([["1700", "later"]]);
  w.plugin.rerenderPlanBlocks();
  assert.equal(face(w, card.querySelector(PILL)).text, "1 · 17:00");
  w.load([]);
  w.plugin.rerenderPlanBlocks();
  assert.equal(card.querySelector(PILL), null, "a finished queue is gone when the header comes back");
});

test("a card in the note's body counts as well", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later")] });
  const pane = livePane(w.doc, w, DAY);
  pane.content.remove();
  w.plugin.buildIntentionCardDecorations(pane.view);
  await flush();
  assert.equal(w.plugin.intentionCardSlots.get(pane.scope).node, null);
  const widget = w.plugin.buildIntentionCardDecorations(pane.view).ranges[0].value.spec.widget;
  const card = widget.toDOM();
  el(w.doc, "div", "cm-content", pane.sizer).appendChild(card);
  assert.equal(card.querySelector(PILL), null);
  w.load([["1530", "later"]]);
  w.plugin.rerenderPlanBlocks();
  assert.equal(face(w, card.querySelector(PILL)).text, "1 · 15:30");
  // A widget drawn later has it from the start.
  assert.ok(widget.toDOM().querySelector(PILL));
});

test("a failing meter costs only the pill", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later")] });
  w.load([["1530", "later"]]);
  w.plugin.dayCardSnoozeFace = () => { throw new Error("broken"); };
  const { card, pill } = await mountLive(w);
  assert.equal(pill(), null);
  assert.equal(card.querySelectorAll(".bob-intention-card-intention").length, 1);
  assert.doesNotThrow(() => w.plugin.rerenderPlanBlocks());
});

test("the marks' display toggles leave the meter alone", async (t) => {
  const w = await snoozeWorld(t, { tasks: [task("later")] });
  w.load([["1530", "later"]]);
  const pane = await mountLive(w);
  const { plugin } = w;
  plugin.snoozeMarksEnabled = plugin.todayMarksEnabled = true;
  for (const [name, toggle] of [["snoozeMarksEnabled", "toggleSnoozeMarks"], ["todayMarksEnabled", "toggleTodayMarks"]]) {
    plugin[toggle]();
    assert.equal(plugin[name], false, name);
    plugin.rerenderPlanBlocks();
    assert.equal(face(w, pane.pill()).text, "1 · 15:30", name);
  }
});

test("the stylesheet gives the meter one home per pane", () => {
  const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "../plugins/bob-ledger-tools/styles.css"), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " ");
  assert.ok(css.includes(":is(.cm-editor, .markdown-preview-view):has(.bob-day-card-snooze) "
    + ".bob-plan-snoozed:not(:is(.markdown-embed, .internal-embed, .hover-popover, .canvas-node) *) { display: none; }"));
  assert.equal(css.split(".bob-day-card-snooze)").length, 2, "only that rule hides anything");
  assert.match(css, /\.bob-day-card-snooze\.is-due \{ --bob-day-card-snooze-accent: var\(--color-orange\); \}/);
  assert.match(css, /\.bob-day-card-snooze:focus-visible \{ outline: 2px solid/);
  assert.match(css, /@media \(forced-colors: active\) \{[^@]*\.bob-day-card-snooze \{ border-color: CanvasText; color: CanvasText; \}/);
});
