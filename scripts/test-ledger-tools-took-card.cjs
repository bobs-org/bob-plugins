require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const modalHarness = require("./modal-harness.cjs");
const { ElementStub, ModalStub, click, pressKey } = modalHarness;
global.document = {
  createElement: (tag) => new ElementStub({ tag }),
  get activeElement() { return modalHarness.activeElement; },
};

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

function cleanTwoOffer() {
  const offer = sampleOffer();
  offer.slots[0].options[1] = {
    n: 2, minutes: 10, verdict: "ok", answer: "2", window: "1445-1455", manual: "x=…",
  };
  return offer;
}

function cleanDigitOffer() {
  const offer = sampleOffer();
  offer.slots[0].options = Array.from({ length: 9 }, (_, index) => {
    const n = index + 1;
    return {
      n,
      minutes: n * 5,
      verdict: "ok",
      answer: String(n),
      window: `${String(1455 - n * 5).padStart(4, "0")}-${String(1455).padStart(4, "0")}`,
      manual: "x=…",
    };
  });
  return offer;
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
  if (args.scope) modal.scope = args.scope;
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

function fakeScope() {
  return {
    calls: [],
    unregistered: [],
    fn: null,
    register(mods, key, fn) {
      this.calls.push({ mods, key, fn });
      this.fn = fn;
      return { id: this.calls.length };
    },
    unregister(ref) { this.unregistered.push(ref); },
  };
}

test("scope routes the first key from the underlying editor and keeps selection live", async () => {
  const scope = fakeScope();
  const results = [];
  let resolveOffer;
  const offer = new Promise((resolve) => { resolveOffer = resolve; });
  const modal = openCard({ scope, offer, provisional: provisional(), onDone: (result) => results.push(result) });
  assert.equal(scope.calls.length, 1);
  assert.equal(scope.calls[0].mods, null);
  assert.equal(scope.calls[0].key, null);
  assert.equal((modal.contentEl._listeners.keydown || []).length, 0);

  resolveOffer(cleanTwoOffer());
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(modal.offer.slots[0].options.find((option) => option.n === 2).verdict, "ok");

  const editor = new ElementStub({ tag: "textarea" });
  modalHarness.body.appendChild(editor);
  editor.focus();
  let event = pressKey(modal, "l", { target: editor });
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.propagationStopped, true);
  assert.equal(modal.duration, 2);
  assert.match(textOf(modal.messageEl), /10 minutes/);
  assert.equal(modalHarness.activeElement, keycap(modal, 2));
  assert.deepEqual(results, [], "movement highlights without accepting");

  event = pressKey(modal, "l");
  assert.equal(event.defaultPrevented, true);
  assert.equal(modal.duration, 3);
  assert.match(textOf(modal.messageEl), /15 minutes/);
  assert.deepEqual(results, [], "the next highlight also leaves the card open");

  event = pressKey(modal, "2");
  assert.equal(event.defaultPrevented, true);
  assert.deepEqual(results, [{ answer: "2" }]);
  assert.equal(scope.unregistered.length, 1, "acceptance releases the scope");
});

test("pending offer preserves raw input focus and provisional duration choice", async () => {
  let resolveOffer;
  const offer = new Promise((resolve) => { resolveOffer = resolve; });
  const modal = openCard({ offer, provisional: provisional() });
  modal.handleKey(keyEvent("l", modal.contentEl));
  assert.equal(modal.duration, 2);
  modal.handleKey(keyEvent("=", modal.contentEl));
  modal.rawInput.value = "2";
  modal.rawInput.selectionStart = 1;
  modal.rawInput.selectionEnd = 1;
  modal.rawInput.focus();

  resolveOffer(cleanTwoOffer());
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(modal.duration, 2, "an available provisional highlight survives offer arrival");
  assert.equal(modal.rawInput.value, "2");
  assert.equal(modalHarness.activeElement, modal.rawInput, "offer rendering keeps raw input focused");
  modal.close();
});

test("DOM fallback routes keyboard events once and native dismissal tears it down", () => {
  const modal = openCard({ provisional: provisional(), offer: cleanDigitOffer() });
  const keydown = modal.contentEl._listeners.keydown || [];
  assert.equal(keydown.length, 1);
  let event = pressKey(modal, "l");
  assert.equal(event.defaultPrevented, true);
  assert.equal(modal.duration, 2);
  assert.equal(modalHarness.activeElement, keycap(modal, 2));
  modal.close();
  assert.equal((modal.contentEl._listeners.keydown || []).length, 0);
});

test("digit confirmation rejects repeats, duplicate delivery, and Enter", () => {
  const scope = fakeScope();
  const results = [];
  const modal = openCard({ scope, provisional: provisional(), offer: sampleOffer(), onDone: (result) => results.push(result) });
  const repeatedFirst = pressKey(modal, "2", { repeat: true });
  assert.equal(repeatedFirst.defaultPrevented, true);
  assert.equal(modal.armedDigit, null, "a held first digit does not arm confirmation");
  assert.deepEqual(results, []);

  keycap(modal, 2).focus();
  const first = keyEvent("2", keycap(modal, 2));
  assert.equal(scope.fn(first), false);
  assert.equal(modal.armedDigit, 2);
  assert.match(textOf(modal.messageEl), /press 2 again to trim/);
  assert.equal(modalHarness.activeElement, keycap(modal, 2));
  assert.equal(keycap(modal, 2).getAttribute("aria-checked"), "true");
  assert.equal(keycap(modal, 2).getAttribute("tabindex"), "0");
  assert.equal(scope.fn(first), false, "the same event object is processed once");
  assert.deepEqual(results, []);

  pressKey(modal, "2", { repeat: true });
  pressKey(modal, "Enter");
  assert.deepEqual(results, [], "repeat and Enter cannot confirm a digit-armed trim");
  pressKey(modal, "2");
  assert.deepEqual(results, [{ answer: "2!" }]);
});

test("Enter warns on a moved trim and requires a fresh deliberate confirmation", () => {
  const scope = fakeScope();
  const results = [];
  const modal = openCard({ scope, provisional: provisional(), offer: sampleOffer(), onDone: (result) => results.push(result) });
  pressKey(modal, "l");
  assert.equal(modal.duration, 2);
  pressKey(modal, "Enter");
  assert.equal(modal.armedDigit, null);
  assert.deepEqual(results, []);
  assert.match(textOf(modal.messageEl), /Press Enter or 2 again/);
  pressKey(modal, "Enter", { repeat: true });
  assert.deepEqual(results, [], "held Enter cannot acknowledge the warning");
  pressKey(modal, "Enter");
  assert.deepEqual(results, [{ answer: "2!" }]);

  const gapResults = [];
  const gap = openCard({ scope: fakeScope(), provisional: provisional(), offer: sampleOffer(), onDone: (result) => gapResults.push(result) });
  pressKey(gap, "Tab");
  assert.match(textOf(gap.messageEl), /gap has a note/);
  pressKey(gap, "Enter");
  assert.deepEqual(gapResults, []);
  pressKey(gap, "Enter");
  assert.deepEqual(gapResults, [{ answer: "1~1245" }]);
});

test("movement bounds, radio state, slots, clicking, and refusals stay in the scope path", () => {
  const movement = openCard({ scope: fakeScope(), provisional: provisional(), offer: cleanDigitOffer() });
  pressKey(movement, "h");
  assert.equal(movement.duration, 1, "duration movement stops at one");
  for (let index = 0; index < 9; index += 1) pressKey(movement, "l");
  assert.equal(movement.duration, 9, "duration movement stops at nine");
  assert.equal(keycap(movement, 9).getAttribute("aria-checked"), "true");
  assert.equal(keycap(movement, 9).getAttribute("tabindex"), "0");
  pressKey(movement, "l");
  assert.equal(movement.duration, 9);
  pressKey(movement, "ArrowLeft");
  assert.equal(movement.duration, 8);
  click(keycap(movement, 2));
  assert.equal(movement.duration, 2);
  pressKey(movement, "ArrowRight");
  assert.equal(movement.duration, 3, "keyboard movement still works after a click");
  movement.close();

  const slots = openCard({ scope: fakeScope(), provisional: provisional(), offer: sampleOffer() });
  pressKey(slots, "Tab");
  assert.equal(slots.slotIndex, 1);
  pressKey(slots, "Tab", { shiftKey: true });
  assert.equal(slots.slotIndex, 0);
  pressKey(slots, "~", { shiftKey: true });
  assert.equal(slots.slotIndex, 1);
  pressKey(slots, "ArrowUp");
  assert.equal(slots.slotIndex, 0);
  pressKey(slots, "ArrowDown");
  assert.equal(slots.slotIndex, 1);
  slots.close();

  const slotOffer = sampleOffer();
  slotOffer.slots[1].options = [
    { n: 2, minutes: 10, verdict: "ok", answer: "2~1245", window: "1240-1245", manual: "x=…" },
  ];
  const clickedSlotResults = [];
  const clickedSlot = openCard({ scope: fakeScope(), provisional: provisional(), offer: slotOffer, onDone: (result) => clickedSlotResults.push(result) });
  click(clickedSlot.slotsEl.children[1]);
  assert.equal(clickedSlot.slotIndex, 1);
  assert.equal(clickedSlot.duration, 2, "a clicked slot picks its first available duration when needed");
  assert.equal(keycap(clickedSlot, 2).getAttribute("aria-checked"), "true");
  assert.deepEqual(clickedSlotResults, [], "clicking a slot only highlights it");
  clickedSlot.close();

  const refused = openCard({ scope: fakeScope(), provisional: provisional(), offer: sampleOffer() });
  const results = [];
  refused.onDone = (result) => results.push(result);
  pressKey(refused, "3");
  assert.equal(refused.settled, false);
  assert.equal(refused.duration, 3);
  assert.match(textOf(refused.messageEl), /No free window/);
  assert.deepEqual(results, []);
  refused.close();
});

test("all clean digits accept once, while raw typing and validation stay native", async () => {
  for (let n = 1; n <= 9; n += 1) {
    const scope = fakeScope();
    const results = [];
    const modal = openCard({ scope, provisional: provisional(), offer: cleanDigitOffer(), onDone: (result) => results.push(result) });
    const event = pressKey(modal, String(n));
    assert.equal(event.defaultPrevented, true);
    assert.deepEqual(results, [{ answer: String(n) }]);
  }

  let validations = 0;
  const raw = openCard({
    scope: fakeScope(),
    provisional: provisional(),
    validateRaw: async (answer) => {
      validations += 1;
      assert.equal(answer, "hl2q");
      return validations === 1
        ? { ok: false, message: "Try a valid Took token." }
        : { ok: true };
    },
  });
  pressKey(raw, "=");
  const rawInput = raw.rawInput;
  for (const key of ["h", "l", "2", "q"]) {
    const event = pressKey(raw, key);
    assert.equal(event.defaultPrevented, false, `${key} remains native input`);
    rawInput.value += key;
  }
  assert.equal(raw.duration, 1, "raw keys do not move the card selection");
  const firstEnter = pressKey(raw, "Enter");
  pressKey(raw, "Enter");
  assert.equal(firstEnter.defaultPrevented, true);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(validations, 1, "duplicate Enter does not validate twice");
  assert.equal(raw.settled, false);
  assert.match(textOf(raw.messageEl), /Try a valid Took token/);
  const result = new Promise((resolve) => { raw.onDone = resolve; });
  rawInput.value = "hl2q";
  pressKey(raw, "Enter");
  assert.deepEqual(await result, { answer: "hl2q" });
  assert.equal(validations, 2, "a validation refusal can be retried");
});

test("zero and every close route finish once and release the modal scope", () => {
  const zeroScope = fakeScope();
  const zeroResults = [];
  const zero = openCard({ scope: zeroScope, provisional: provisional(), offer: cleanDigitOffer(), onDone: (result) => zeroResults.push(result) });
  pressKey(zero, "0");
  assert.deepEqual(zeroResults, [{ answer: "0" }]);
  assert.equal(zeroScope.unregistered.length, 1);

  const editor = new ElementStub({ tag: "textarea" });
  modalHarness.body.appendChild(editor);
  for (const [key, modifiers] of [
    ["Escape", {}],
    ["q", { target: editor }],
    ["[", { ctrlKey: true, code: "BracketLeft" }],
  ]) {
    const scope = fakeScope();
    const results = [];
    const modal = openCard({ scope, provisional: provisional(), onDone: (result) => results.push(result) });
    pressKey(modal, key, modifiers);
    assert.deepEqual(results, [{ cancel: true }]);
    assert.equal(scope.unregistered.length, 1);
  }
});

test("unbound, modified, and composing keys pass through without changing the choice", () => {
  const modal = openCard({ scope: fakeScope(), provisional: provisional(), offer: cleanDigitOffer() });
  for (const [key, modifiers] of [
    ["x", {}],
    ["l", { ctrlKey: true }],
    ["2", { metaKey: true }],
    ["h", { isComposing: true }],
    ["l", { keyCode: 229 }],
  ]) {
    const event = pressKey(modal, key, modifiers);
    assert.equal(event.defaultPrevented, false, `${key} is not consumed`);
    assert.equal(modal.duration, 1);
    assert.equal(modal.settled, false);
  }
  modal.close();
});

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

test("a timer day names no window until Bob answers, then the footer says what 0 will do", () => {
  const modal = openCard({ provisional: provisional({ slotLabel: "checking today's times" }) });
  for (const element of [modal.slotsEl, modal.messageEl, modal.announcementEl]) {
    assert.match(textOf(element), /checking today's times/);
    assert.doesNotMatch(textOf(element), /ending now/);
  }
  assert.match(textOf(modal.footerEl), /· 0 no session ·/);
  modal.acceptOffer(sampleOffer({ zero: { disposition: "joined", label: "no new session · joins PLAN", guard: "abc123" } }));
  assert.match(textOf(modal.footerEl), /· 0 no new session · joins PLAN ·/);
  assert.match(textOf(modal.slotsEl), /ending now/);
  modal.close();
});

test("an idle day still starts on ending now, and an older offer keeps the plain footer", () => {
  const modal = openCard({ provisional: provisional() });
  assert.match(textOf(modal.slotsEl), /ending now/);
  modal.acceptOffer(sampleOffer());
  assert.match(textOf(modal.footerEl), /· 0 no session ·/);
  modal.close();
});
