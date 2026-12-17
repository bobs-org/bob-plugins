require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ElementStub, ModalStub } = require("./modal-harness.cjs");
global.document = { createElement: (tag) => new ElementStub({ tag }) };

class TestModal extends ModalStub {}
const originalLoad = Module._load;
Module._load = function loadTookCardObsidian(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class TestMarkdownView {},
      MarkdownRenderer: { render: () => Promise.resolve() },
      Modal: TestModal,
      Notice: class TestNotice {},
      Platform: { isDesktopApp: true },
      Plugin: class TestPlugin {},
      normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return { EditorView: { updateListener: { of: (fn) => ({ fn }) } }, keymap: { of: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
require("../plugins/bob-ledger-tools/main.js");
const { helpers } = require("./ledger-tools-harness.cjs");

function sampleOffer(overrides = {}) {
  return {
    supported: true,
    eligible: true,
    name: "READ",
    clock: "on",
    hue: { hue: "aqua", display: "Aqua" },
    as_of: "1455",
    default: { slot: 0, n: 1, answer: "1" },
    slots: [
      {
        key: "now", kind: "now", label: "ending now", edge: "1455", rounded: 0,
        options: [
          { n: 1, minutes: 5, verdict: "ok", answer: "1", window: "1450-1455", manual: "x=…" },
          { n: 2, minutes: 10, verdict: "trim", answer: "2!", window: "1445-1455", trim: { name: "FIX", minutes: 5 }, message: "takes 5m from FIX · press 2 again to trim" },
          { n: 3, minutes: 15, verdict: "refuse", code: "no_slot", message: "No free 15m slot" },
        ],
      },
      {
        key: "gap-1", kind: "gap", label: "gap 12:45", edge: "1245", rounded: 0,
        gap: { start: "12:45", end: "13:45", minutes: 60, note: "lunch" },
        options: [{ n: 1, minutes: 5, verdict: "ok", answer: "1~1245", window: "1240-1245" }],
      },
    ],
    ribbon: { before: { name: "FIX", start: "13:45", end: "13:55", clock: "on", hue: "blue" }, after: null },
    ...overrides,
  };
}

function provisional(overrides = {}) {
  return {
    task: { title: "Read Claude reset support request", name: "READ", clock: "on", hue: "aqua" },
    asOf: "1455",
    ribbon: null,
    ...overrides,
  };
}

function keyEvent(key, target, extra = {}) {
  return {
    key,
    target,
    prevented: false,
    stopped: false,
    preventDefault() { this.prevented = true; },
    stopPropagation() { this.stopped = true; },
    ...extra,
  };
}

function openCard(args = {}) {
  const app = { plugins: { plugins: {} } };
  const model = helpers.tookCardNormalizeProvisional(args);
  const modal = new helpers.TookCardModal(app, model, { validateRaw: args.validateRaw, onDone: args.onDone });
  modal.open();
  if (args.offer && typeof args.offer.then === "function") args.offer.then((value) => modal.acceptOffer(value));
  else if (args.offer) modal.acceptOffer(args.offer);
  return modal;
}

function textOf(root) {
  const parts = [];
  if (root && root.textContent) parts.push(root.textContent);
  for (const child of root && root.children || []) parts.push(textOf(child));
  return parts.join("");
}

function keycap(modal, n) {
  return modal.keycaps.children.find((child) => child.getAttribute("data-duration") === String(n));
}

test("past_record offer decoding keeps Bob's windows, verdicts, and dirty gap notes", () => {
  const offer = helpers.tookCardNormalizeOffer({ past_record: sampleOffer() });
  assert.equal(offer.name, "READ");
  assert.equal(offer.hue, "aqua");
  assert.equal(offer.slots[0].options[1].answer, "2!");
  assert.deepEqual(offer.slots[0].options[0].window, { start: "14:50", end: "14:55" });
  assert.equal(helpers.tookCardOptionIsDirty(offer.slots[1].options[0], offer.slots[1]), true);
  assert.equal(helpers.tookCardNormalizeOffer({ supported: true, eligible: false, reason: "not_today" }), null);
  assert.equal(helpers.tookCardNormalizeWindow("2510-2515"), null);
});

test("Took API builds its provisional day ribbon from the cached Stats report", () => {
  const host = Object.create(helpers.BobLedgerToolsTookCardMixin.prototype);
  let peeks = 0;
  host.dayRibbonLocalToday = () => "2026-12-17";
  host.dayRibbonNowMinute = () => "14:55";
  host.statsPeek = () => {
    peeks += 1;
    return {
      fetchedAt: "2026-12-17T14:55:00",
      report: {
        day_spans: [{
          version: 1,
          date: "2026-12-17",
          state: "closed",
          span: { start: "09:00", end: "14:55", minutes: 355 },
          segments: [{ kind: "session", name: "FIX", start: "09:00", end: "12:00", clock: "worked", hue: "blue" }],
          display: { span: "5h 55m", summary: "Worked 3h", coverage: "100%" },
          warnings: [],
        }],
      },
    };
  };
  const model = host.tookCardProvisional({ task: { title: "Fix the build", name: "FIX" } });
  assert.equal(peeks, 1);
  assert.equal(model.ribbon.present, true);
  assert.equal(model.ribbon.isToday, true);
  assert.equal(model.ribbon.segments[0].name, "FIX");
  assert.equal(model.ribbon.liveMinute, "14:55");
});

test("the modal renders provisional task details and a radio group of durations", () => {
  const modal = openCard({ provisional: provisional() });
  assert.match(textOf(modal.contentEl), /Read Claude reset support request/);
  assert.match(textOf(modal.contentEl), /How long did it take\?/);
  assert.equal(modal.keycaps.getAttribute("role"), "radiogroup");
  assert.equal(modal.keycaps.children.length, 9);
  assert.equal(keycap(modal, 1).getAttribute("aria-checked"), "true");
  assert.equal(keycap(modal, 2).getAttribute("aria-checked"), "false");
  modal.close();
});

test("offer arrival merges Bob slots and puts the offered window on the shared ribbon", async () => {
  const ribbon = {
    day: "2026-12-17",
    present: true,
    isToday: true,
    liveMinute: "14:55",
    summary: "Worked 2h",
    legendLeft: "09:00",
    legendRight: "15:00",
    quality: "ok",
    segments: [{ kind: "session", start: "09:00", end: "12:00", minutes: 180, name: "FIX", type: "FIX", clock: "worked", hue: "blue", tooltip: "FIX" }],
    daySpan: { span: { start: "09:00", end: "14:55" }, segments: [], state: "closed", warnings: [] },
  };
  let resolveOffer;
  const offer = new Promise((resolve) => { resolveOffer = resolve; });
  const modal = openCard({ provisional: provisional({ ribbon }), offer });
  assert.equal(modal.offer, null, "the card opens before Bob's dry-run is ready");
  resolveOffer(sampleOffer());
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(modal.offer.slots.length, 2);
  assert.match(textOf(modal.contentEl), /ending now/);
  assert.match(textOf(modal.contentEl), /5m/);
  const ghost = modal.ribbonHost.children[0].children[1].children.find((child) => child.classList.contains("bob-took-ribbon-ghost"));
  assert.ok(ghost, "the selected Bob window is rendered as a ghost block");
  assert.equal(ghost.getAttribute("aria-hidden"), "true");
  modal.close();
});

test("a digit pressed before the offer arrives still resolves to Bob for validation", async () => {
  let resolveOffer;
  const offer = new Promise((resolve) => { resolveOffer = resolve; });
  const modal = openCard({ provisional: provisional(), offer });
  const result = modalResult(modal);
  modal.handleKey(keyEvent("4", modal.contentEl));
  assert.deepEqual(await result, { answer: "4" });
  resolveOffer(sampleOffer());
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(modal.offer, null, "late offer is ignored after an answer is committed");
});

function modalResult(modal) {
  return new Promise((resolve) => { modal.onDone = resolve; });
}

test("clean digits commit immediately; dirty trim windows require the same digit twice", async () => {
  const clean = openCard({ provisional: provisional() });
  clean.acceptOffer(sampleOffer());
  const cleanResult = modalResult(clean);
  clean.handleKey(keyEvent("1", clean.contentEl));
  assert.deepEqual(await cleanResult, { answer: "1" });

  const dirty = openCard({ provisional: provisional() });
  dirty.acceptOffer(sampleOffer());
  const dirtyResult = modalResult(dirty);
  dirty.handleKey(keyEvent("2", dirty.contentEl));
  assert.equal(dirty.settled, false);
  assert.match(textOf(dirty.messageEl), /press 2 again to trim/);
  dirty.handleKey(keyEvent("2", dirty.contentEl));
  assert.deepEqual(await dirtyResult, { answer: "2!" });
});

test("annotated gap options are guarded, while slot cycling updates the selected radio state", async () => {
  const modal = openCard({ provisional: provisional() });
  modal.acceptOffer(sampleOffer());
  modal.handleKey(keyEvent("Tab", modal.contentEl));
  assert.equal(modal.slotIndex, 1);
  assert.match(textOf(modal.messageEl), /gap has a note: ◦ lunch/);
  const result = modalResult(modal);
  modal.handleKey(keyEvent("1", modal.contentEl));
  assert.equal(modal.settled, false);
  modal.handleKey(keyEvent("1", modal.contentEl));
  assert.deepEqual(await result, { answer: "1~1245" });

  const next = openCard({ provisional: provisional() });
  next.acceptOffer(sampleOffer());
  next.handleKey(keyEvent("ArrowRight", next.contentEl));
  assert.equal(next.duration, 2);
  assert.equal(keycap(next, 2).getAttribute("aria-checked"), "true");
  next.close();
});

test("Enter uses Bob's default, 0 records no session, and cancel keys resolve cancel", async () => {
  const enter = openCard({ provisional: provisional() });
  enter.acceptOffer(sampleOffer());
  const enterResult = modalResult(enter);
  enter.handleKey(keyEvent("Enter", enter.contentEl));
  assert.deepEqual(await enterResult, { answer: "1" });

  const zero = openCard({ provisional: provisional() });
  const zeroResult = modalResult(zero);
  zero.handleKey(keyEvent("0", zero.contentEl));
  assert.deepEqual(await zeroResult, { answer: "0" });

  for (const event of [keyEvent("Escape", {}), keyEvent("q", {}), keyEvent("[", {}, { ctrlKey: true, code: "BracketLeft" })]) {
    const canceled = openCard({ provisional: provisional() });
    const result = modalResult(canceled);
    canceled.handleKey(event);
    assert.deepEqual(await result, { cancel: true });
  }
});

test("raw edit leaves Bob's teaching errors inline and resolves the accepted token", async () => {
  let calls = 0;
  const modal = openCard({
    provisional: provisional(),
    validateRaw: async (answer, card) => {
      calls += 1;
      assert.equal(answer, "7x");
      if (calls === 1) {
        card.showError("7x is not a valid Took answer; try 7 or 7!");
        return { ok: false, message: "7x is not a valid Took answer; try 7 or 7!" };
      }
      return { ok: true };
    },
  });
  const result = modalResult(modal);
  modal.handleKey(keyEvent("=", modal.contentEl));
  modal.rawInput.value = "7x";
  modal.handleKey(keyEvent("Enter", modal.rawInput));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(modal.settled, false);
  assert.match(textOf(modal.messageEl), /not a valid Took answer/);
  modal.handleKey(keyEvent("Enter", modal.rawInput));
  assert.deepEqual(await result, { answer: "7x" });
});
