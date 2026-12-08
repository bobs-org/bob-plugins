// Regression coverage for relation-label rendering and picker gesture latches.
"use strict";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ElementStub } = require("./modal-harness.cjs");

const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    class EmptyClass {}
    return {
      MarkdownView: EmptyClass,
      Modal: class extends EmptyClass {},
      Notice: class {
        constructor(message) { notices.push(String(message)); }
      },
      Plugin: EmptyClass,
      parseYaml: () => ({}),
    };
  }
  if (request === "@codemirror/view") return { EditorView: class {} };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  return originalLoad.call(this, request, parent, isMain);
};
const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

function keyEvent(key, options = {}) {
  return {
    key,
    keyCode: options.keyCode || (key === "Enter" ? 13 : 0),
    target: options.target || null,
    ctrlKey: options.ctrlKey === true,
    metaKey: options.metaKey === true,
    shiftKey: options.shiftKey === true,
    altKey: options.altKey === true,
    repeat: options.repeat === true,
    isComposing: false,
    preventDefault() { this.defaultPrevented = true; },
    stopPropagation() { this.propagationStopped = true; },
  };
}

function pickerForLatch(overrides = {}) {
  const picker = Object.create(helpers.BulletPropertyPickerModal.prototype);
  Object.assign(picker, {
    opening: false,
    pickerOpen: true,
    selectedIndex: 0,
    visibleItems: [{}],
    relationStage: false,
    hasTaskCard: false,
    close() { this.pickerOpen = false; },
    ...overrides,
  });
  return picker;
}

async function settlePickerGesture() {
  await new Promise((resolve) => setImmediate(resolve));
}

test("the modal DOM stub rejects empty and spaced class tokens", () => {
  const row = new ElementStub();
  assert.throws(() => row.classList.add("is-disabled is-relation-cancel-disabled"), {
    name: "InvalidCharacterError",
  });
  assert.throws(() => row.classList.add(""), { name: "SyntaxError" });
  assert.throws(() => row.classList.toggle("two words", false), { name: "InvalidCharacterError" });
  assert.throws(() => row.classList.remove(""), { name: "SyntaxError" });
  assert.throws(() => row.classList.contains("has space"), { name: "InvalidCharacterError" });
});

test("disabled moving cancel and complete rows use separate DOM class tokens", () => {
  const picker = Object.create(helpers.BulletPropertyPickerModal.prototype);
  const cancelRow = new ElementStub();
  const completeRow = new ElementStub();
  picker.renderRelationLabelItem({
    kind: "relation-label", label: "superseded by", typed: false, disabled: true,
    configuredCancel: true, configuredMovesDependents: true,
  }, cancelRow, "");
  picker.renderRelationLabelItem({
    kind: "relation-label", label: "implemented by", typed: false, disabled: true,
    configuredComplete: true, configuredMovesDependents: true,
  }, completeRow, "");
  assert.ok(cancelRow.classList.contains("is-disabled"));
  assert.ok(cancelRow.classList.contains("is-relation-cancel-disabled"));
  assert.ok(completeRow.classList.contains("is-disabled"));
  assert.ok(completeRow.classList.contains("is-relation-complete-disabled"));
});

test("relation consequence strip and Enter footer render moving-close progress", () => {
  const preview = { cancels: [{ text: "Source", blockId: "src" }], completes: [] };
  const strip = {
    spans: [],
    empty() { this.spans = []; },
    createSpan(options) { this.spans.push(options); },
  };
  const picker = Object.create(helpers.BulletPropertyPickerModal.prototype);
  Object.assign(picker, {
    stage: "relation-label",
    selectedIndex: 0,
    visibleItems: [{
      kind: "relation-label",
      label: "superseded by",
      configuredCancel: true,
      configuredMovesDependents: true,
      cancelPreview: preview,
      closePreview: preview,
    }],
    relationMoveInFlight: "preview",
    isRelationStage: () => false,
    ensureRelationConsequenceStrip: () => strip,
    relationLabelCloseCounts: () => ({ closeCount: 1, cancelCount: 1, completeCount: 0 }),
    relationLabelCloseNonce: () => null,
    relationMoveStateForLabel: () => ({
      configured: true,
      estimate: { available: true, count: 1 },
      target: { displayText: "Target" },
    }),
    relationCancelPreviewForLabel: () => preview,
    getRawQuery: () => "super",
    readRelationLabelHiddenCount: () => 0,
    relationLabelMode: "add",
    relationLabelOneOff: false,
    relationLabelTabNoMatch: false,
  });
  picker.refreshRelationConsequenceStrip();
  assert.equal(strip.spans[0].text, "⛓ checking with bob…");
  assert.equal(picker.getRelationLabelFooterHints()[4].label, "working…");
  picker.relationMoveInFlight = "apply";
  picker.refreshRelationConsequenceStrip();
  assert.equal(strip.spans[0].text, "⛓ moving dependents…");
  picker.relationMoveInFlight = null;
  assert.notEqual(picker.getRelationLabelFooterHints()[4].label, "working…");
});

test("all four latched keydown gestures catch synchronous throws and release opening", async () => {
  const oldConsoleError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const cases = [
      {
        name: "relation field",
        picker: pickerForLatch({
          stage: "value",
          relationStage: true,
          chooseRelationTask() { throw new Error("relation sync throw"); },
        }),
        event: keyEvent("Enter", { ctrlKey: true }),
        notice: "Could not open the relation field — see the console",
      },
      {
        name: "schedule review",
        picker: pickerForLatch({
          stage: "schedule-review",
          confirmScheduleReview() { throw new Error("review sync throw"); },
        }),
        event: keyEvent("Enter"),
        notice: "Could not confirm the schedule review — see the console",
      },
      {
        name: "marked dependencies",
        picker: pickerForLatch({
          stage: "value",
          isLocalTaskStage: () => true,
          isCountedSession: () => false,
          getMarkedCount: () => 1,
          commitMarkedDependencies() { throw new Error("dependencies sync throw"); },
        }),
        event: keyEvent("Enter"),
        notice: "Could not save the marked dependencies — see the console",
      },
      {
        name: "scheduled date",
        picker: pickerForLatch({
          stage: "value",
          isScheduledValueStage: () => true,
          visibleItems: [{}],
          commitScheduledDateItem() { throw new Error("date sync throw"); },
        }),
        event: keyEvent("Enter", { shiftKey: true }),
        notice: "Could not save the scheduled date — see the console",
      },
    ];
    for (const entry of cases) {
      notices.length = 0;
      entry.picker.handleKeydown(entry.event);
      assert.equal(entry.picker.opening, true, `${entry.name} should hold the short gesture lock`);
      await settlePickerGesture();
      assert.equal(entry.picker.opening, false, `${entry.name} should release the gesture lock`);
      assert.deepEqual(notices, [entry.notice], `${entry.name} should show exactly one Notice`);
    }
    assert.equal(logged.length, cases.length);
    assert.ok(logged.every((row) => String(row[0]).startsWith("[bob-navigation-hotkeys]")));
  } finally {
    console.error = oldConsoleError;
  }
});

test("relation-label commit rejection shows one Notice and releases openItemAtIndex", async () => {
  notices.length = 0;
  const oldConsoleError = console.error;
  const logged = [];
  console.error = (...args) => logged.push(args);
  try {
    const picker = pickerForLatch({
      resetRelationMergeCommit() {},
      beginRelationMovePreviewStage() {},
      readRelationLabelSuggestions() { return []; },
      readRelationLabelHiddenCount() { return 0; },
      getRelationLabelFooterHints() { return []; },
      subscribeRelationLabelChanges() {},
      applyOptions(options) {
        this.items = options.items;
        this.visibleItems = options.items;
        this.openItem = options.openItem;
        this.footerHints = options.footerHints;
      },
      commitRelationLabel: async () => { throw new Error("relation commit rejected"); },
    });
    picker.headerIconEl = null;
    picker.resultsEl = null;
    picker.showRelationLabelStage([{ path: "Tasks.md" }]);
    picker.visibleItems = [{ kind: "relation-label", label: "superseded by" }];
    await picker.openItemAtIndex(0);
    assert.equal(picker.opening, false);
    assert.deepEqual(notices, ["Could not link — see the console"]);
    assert.equal(logged.length, 1);
    assert.match(String(logged[0][0]), /^\[bob-navigation-hotkeys\]/u);
  } finally {
    console.error = oldConsoleError;
  }
});
