require("./hermetic-bob-env.cjs");
const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");
const { ModalStub } = require("./modal-harness.cjs");

// GapNoteModal extends the Obsidian Modal base at load: stub Obsidian with
// the modal-harness Modal BEFORE the shared harness loads (and caches) the
// bundle. The shared ledger-tools harness intentionally stays Modal-free so
// modal base-class branches elsewhere keep their stub-env fallback path.
class TestModal extends ModalStub {}
class TestNotice {
  constructor(message) {
    TestNotice.messages.push(String(message));
  }
}
TestNotice.messages = [];
class TestPlugin {
  constructor(app) {
    this.app = app;
  }
}
const originalLoad = Module._load;
Module._load = function loadGapNoteCardObsidian(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class TestMarkdownView {},
      MarkdownRenderer: { render: () => Promise.resolve() },
      Modal: TestModal,
      Notice: TestNotice,
      Platform: { isDesktopApp: true },
      Plugin: TestPlugin,
      normalizePath: (value) => value,
      parseYaml: (text) => JSON.parse(text),
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  if (request === "@codemirror/view") {
    return {
      EditorView: { updateListener: { of: (listener) => ({ listener }) } },
      keymap: { of: (value) => value },
    };
  }
  return originalLoad.call(this, request, parent, isMain);
};
require("../plugins/bob-ledger-tools/main.js");
const { helpers } = require("./ledger-tools-harness.cjs");

function sampleOffer(overrides = {}) {
  return {
    key: "2026-12-01@1115",
    date: "2026-12-01",
    pin: "1115",
    start: "11:15",
    end: "13:15",
    open: false,
    minutes: 120,
    fill: "x=~1115",
    before: { name: "MEET", start: "10:45", end: "11:15", clock: "worked", hue: "#123456" },
    after: { name: "BUILD", start: "13:15", end: "13:15", clock: "worked", hue: "#654321", running: true },
    display: {
      kicker: "GAP · 11:15–13:15 · 2h 00m",
      prompt: "What filled it?",
      hint: "◦ gap 11:15–13:15 · 2h 00m · note it: bob gaps note -- <what filled it>",
    },
    ...overrides,
  };
}

test("gap note offer normalization keeps the card anatomy", () => {
  const offer = helpers.gapNoteNormalizeOffer(sampleOffer());
  assert.equal(offer.pin, "1115");
  assert.equal(offer.fill, "x=~1115");
  assert.equal(offer.display.kicker, "GAP · 11:15–13:15 · 2h 00m");
  assert.equal(offer.before.name, "MEET");
  assert.equal(offer.after.running, true);
  assert.equal(helpers.gapNoteNormalizeOffer({ offer: sampleOffer() }).key, "2026-12-01@1115");
  assert.equal(helpers.gapNoteNormalizeOffer({ pin: "9999" }), null);
  assert.equal(helpers.gapNoteNormalizeOffer(null), null);
  assert.equal(helpers.gapNoteNormalizeOffer({ ...sampleOffer(), pin: "8:45" }).pin, "0845");
});

test("gap note open requests accept an offer or an explicit date and pin", () => {
  const viaOffer = helpers.gapNoteOpenRequest({ offer: sampleOffer() });
  assert.equal(viaOffer.kind, "offer");
  const viaPin = helpers.gapNoteOpenRequest({ date: "2026-12-01", pin: "1115" });
  assert.equal(viaPin.kind, "pin");
  assert.equal(helpers.gapNoteCardPin(viaPin), "1115");
  assert.equal(helpers.gapNoteCardDate(viaOffer), "2026-12-01");
  assert.equal(helpers.gapNoteOpenRequest({ date: "2026-13-40", pin: "1115" }), null);
  assert.equal(helpers.gapNoteOpenRequest({ date: "2026-12-01" }), null);
  assert.equal(helpers.gapNoteOpenRequest({}), null);
});

test("gap note receipt and refusal copy follow the card contract", () => {
  assert.equal(
    helpers.gapNoteReceiptText({ start: "11:15", end: "13:15", text: "lunch with Sam" }),
    "◦ Noted 11:15–13:15 · lunch with Sam",
  );
  assert.equal(helpers.gapNoteReceiptText(null), null);
  assert.match(helpers.gapNoteRefusalMessage("gap_note_pin_covered"), /covered/);
  assert.match(helpers.gapNoteRefusalMessage("gap_note_too_long"), /200/);
  assert.match(helpers.gapNoteRefusalMessage("stale_note", "the daily note changed"), /changed/);
  assert.equal(helpers.gapNoteRefusalMessage("unknown-code", "bob says no"), "bob says no");
  assert.equal(helpers.gapNoteFillText("1115"), "x=~1115");
  assert.equal(helpers.gapNoteFillText("25:00"), null);
  assert.match(helpers.gapNoteMiniRibbonText(sampleOffer()), /MEET.*◦.*BUILD.*now/);
});

test("gap note spawn args and dry-run decode match the CLI contract", () => {
  assert.deepEqual(
    helpers.gapNoteSpawnArgs("2026-12-01", "1115", "lunch", true),
    ["gaps", "note", "-D", "2026-12-01", "-a", "1115", "-f", "json", "-d", "--", "lunch"],
  );
  const receipt = { at: "1115", text: "lunch", line: 9, start: "11:15", end: "13:15", minutes: 120, open: false };
  const decoded = helpers.gapNoteDecodeNoteReport(
    JSON.stringify({ schema_version: 1, ok: true, date: "2026-12-01", note: receipt, replaced: false, cleared: false, dry_run: true }),
    "",
  );
  assert.equal(decoded.ok, true);
  assert.equal(decoded.dryRun, true);
  assert.deepEqual(decoded.note, receipt);
  const refused = helpers.gapNoteDecodeNoteReport(
    JSON.stringify({ schema_version: 1, ok: false, error: { code: "gap_note_pin_covered", message: "covered" } }),
    "",
  );
  assert.equal(refused.ok, false);
  assert.equal(refused.code, "gap_note_pin_covered");
  assert.equal(helpers.gapNoteDecodeNoteReport("not json", "boom").code, "bad-json");
  assert.equal(helpers.gapNoteDecodeNoteReport(JSON.stringify({ schema_version: 2, ok: true }), "").code, "schema-mismatch");
});

function stubApp(overrides = {}) {
  return {
    plugins: { plugins: {} },
    vault: {},
    workspace: {},
    ...overrides,
  };
}

function openCard(app, plugin, request) {
  const modal = new helpers.GapNoteModal(app, plugin, request);
  modal.open();
  return modal;
}

function findByClass(root, name) {
  if (root.classes && root.classes.includes(name)) return root;
  for (const child of root.children || []) {
    const found = findByClass(child, name);
    if (found) return found;
  }
  return null;
}

function textOf(root) {
  const parts = [];
  if (root.textContent) parts.push(root.textContent);
  for (const child of root.children || []) parts.push(textOf(child));
  return parts.join("");
}

function keyEvent(key, target, extra = {}) {
  return {
    key,
    target,
    preventDefault() {},
    stopPropagation() {},
    ...extra,
  };
}

function stubPlugin(app, overrides = {}) {
  return {
    app,
    saves: [],
    async gapNoteCardSave(request, text) {
      this.saves.push({ request, text });
      return { ok: true, receipt: { at: "1115", text, line: 9, start: "11:15", end: "13:15", minutes: 120, open: false } };
    },
    async gapNoteCardCopyFill() {
      return true;
    },
    ...overrides,
  };
}

function todayIso() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

test("gap note modal renders the kicker, prompt, and fill chip", () => {
  const app = stubApp();
  const today = todayIso();
  const modal = openCard(app, stubPlugin(app), helpers.gapNoteOpenRequest({ offer: sampleOffer({ date: today, key: `${today}@1115` }) }));
  assert.match(textOf(modal.contentEl), /GAP · 11:15–13:15 · 2h 00m/);
  assert.equal(modal.inputEl.attributes.placeholder, "What filled it?");
  assert.match(textOf(modal.contentEl), /MEET/);
  assert.match(textOf(modal.contentEl), /record it x=~1115/);
  modal.close();
});

test("gap note modal renders a pin request without an offer ribbon", () => {
  const app = stubApp();
  const modal = openCard(app, stubPlugin(app), helpers.gapNoteOpenRequest({ date: todayIso(), pin: "0845" }));
  assert.match(textOf(modal.contentEl), /GAP · 08:45/);
  assert.equal(modal.inputEl.attributes.placeholder, "What filled it?");
  assert.match(textOf(modal.contentEl), /record it x=~0845/);
  modal.close();
});

test("gap note modal hides the fill chip on past days", () => {
  const app = stubApp();
  const modal = openCard(app, stubPlugin(app), helpers.gapNoteOpenRequest({ date: "2026-12-01", pin: "0845" }));
  assert.match(textOf(modal.contentEl), /GAP · 08:45/);
  assert.doesNotMatch(textOf(modal.contentEl), /record it x=~/);
  modal.close();
});

test("gap note modal shows the full kicker, ribbon, and prefill for a resolved gap", () => {
  const app = stubApp();
  const request = helpers.gapNoteOpenRequest({
    date: todayIso(),
    pin: "11:15",
    initialText: "lunch with Sam",
    gap: {
      start: "11:15",
      end: "13:15",
      display: "2h 00m",
      minutes: 120,
      open: false,
      before: { name: "MEET", start: "10:45", end: "11:15" },
      after: { name: "BUILD", start: "13:15", end: "13:15" },
    },
  });
  assert.equal(request.kind, "pin");
  assert.equal(request.pin, "1115");
  const modal = openCard(app, stubPlugin(app), request);
  assert.match(textOf(modal.contentEl), /GAP · 11:15–13:15 · 2h 00m/);
  assert.match(textOf(modal.contentEl), /MEET.*BUILD/);
  assert.equal(modal.inputEl.value, "lunch with Sam");
  assert.match(textOf(modal.contentEl), /record it x=~1115/);
  modal.close();
});

test("gap note pin context drops invalid gap shapes to the pin kicker", () => {
  const request = helpers.gapNoteOpenRequest({ date: todayIso(), pin: "0845", gap: { start: "nope" } });
  assert.equal(request.kind, "pin");
  assert.equal(request.start, undefined);
  assert.equal(helpers.gapNotePinContextKicker(request), null);
  assert.equal(helpers.gapNotePinContextKicker({ kind: "offer" }), null);
});

test("blank enter skips without saving", async () => {
  const app = stubApp();
  const plugin = stubPlugin(app);
  const modal = openCard(app, plugin, helpers.gapNoteOpenRequest({ date: "2026-12-01", pin: "0845" }));
  modal.inputEl.value = "   ";
  modal.handleCardKey(keyEvent("Enter", modal.inputEl));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(plugin.saves.length, 0);
  assert.equal(modal.isOpen, false);
});

test("enter saves the visible text and closes with a receipt", async () => {
  TestNotice.messages.length = 0;
  const app = stubApp();
  const plugin = stubPlugin(app);
  const modal = openCard(app, plugin, helpers.gapNoteOpenRequest({ date: "2026-12-01", pin: "0845" }));
  modal.inputEl.value = "coffee with Sam";
  modal.handleCardKey(keyEvent("Enter", modal.inputEl));
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(plugin.saves.length, 1);
  assert.equal(plugin.saves[0].text, "coffee with Sam");
  assert.equal(modal.isOpen, false);
  assert.ok(TestNotice.messages.some((message) => message.includes("◦ Noted")), "receipt notice shows the noted range");
});

test("a refusal shows bob's message inline and keeps the draft", async () => {
  const app = stubApp();
  const plugin = stubPlugin(app, {
    async gapNoteCardSave() {
      return { ok: false, error: { code: "gap_note_pin_covered", message: "That minute is inside a session now." } };
    },
  });
  const modal = openCard(app, plugin, helpers.gapNoteOpenRequest({ date: "2026-12-01", pin: "0845" }));
  modal.inputEl.value = "coffee";
  await modal.confirmNote();
  assert.equal(modal.isOpen, true);
  assert.match(textOf(modal.errorEl), /inside a session/);
  assert.equal(modal.inputEl.value, "coffee");
  modal.close();
});

test("escape skips and q types in the input", () => {
  const app = stubApp();
  const plugin = stubPlugin(app);
  const modal = openCard(app, plugin, helpers.gapNoteOpenRequest({ date: "2026-12-01", pin: "0845" }));
  modal.inputEl.value = "q";
  const event = keyEvent("q", modal.inputEl);
  modal.handleCardKey(event);
  assert.equal(event.defaultPrevented, undefined);
  assert.equal(modal.isOpen, true);
  modal.handleCardKey(keyEvent("Escape", modal.inputEl));
  assert.equal(modal.isOpen, false);
  assert.equal(plugin.saves.length, 0);
});

test("ctrl+[ backs out like escape", () => {
  const app = stubApp();
  const modal = openCard(app, stubPlugin(app), helpers.gapNoteOpenRequest({ date: "2026-12-01", pin: "0845" }));
  modal.handleCardKey(keyEvent("[", modal.inputEl, { code: "BracketLeft", ctrlKey: true }));
  assert.equal(modal.isOpen, false);
});

test("recall band attaches with the gap kind when nav is present", () => {
  const attached = [];
  const app = stubApp({
    plugins: {
      plugins: {
        "bob-navigation-hotkeys": {
          api: {
            version: 3,
            logRecall: {
              version: 1,
              attach: (options) => {
                attached.push(options);
                return { detach() {}, handleKeydown: () => false, backOut: () => false, isRecalling: () => false };
              },
            },
          },
        },
      },
    },
  });
  const modal = openCard(app, stubPlugin(app), helpers.gapNoteOpenRequest({ offer: sampleOffer() }));
  assert.equal(attached.length, 1);
  assert.equal(attached[0].kind, "gap");
  assert.equal(attached[0].ownKeys, false);
  modal.close();
  assert.equal(modal.recallHandle, null);
});

function mixinHost(overrides = {}) {
  const host = Object.create(helpers.BobLedgerToolsGapNoteCardMixin.prototype);
  return Object.assign(host, {
    app: stubApp(),
    gapNotesSupport: null,
    supportResult: true,
    opened: [],
    async gapNotesSpawnFetch() {
      return { ok: this.supportResult };
    },
    logHistoryIsDesktop: () => true,
    ...overrides,
  });
}

test("gapNotes.supported caches one probe per session", async () => {
  let calls = 0;
  const host = mixinHost({
    async gapNotesSpawnFetch() {
      calls += 1;
      return { ok: true };
    },
  });
  assert.equal(await host.gapNotesSupported(), true);
  assert.equal(await host.gapNotesSupported(), true);
  assert.equal(calls, 1);
});

test("gapNotes.supported stays false on an older bob", async () => {
  const host = mixinHost({
    async gapNotesSpawnFetch() {
      return { ok: false, code: "bad-json", message: "error: unrecognized subcommand 'gaps'", detail: "" };
    },
  });
  assert.equal(await host.gapNotesSupported(), false);
  assert.equal(host.gapNotesSupport.checked, true);
});

test("gapNotes.open refuses invalid requests and unsupported bobs", async () => {
  const host = mixinHost();
  assert.deepEqual((await host.gapNotesOpen({})).reason, "invalid-request");
  const old = mixinHost({
    async gapNotesSpawnFetch() {
      return { ok: false, code: "bad-json", message: "error: unrecognized subcommand 'gaps'", detail: "" };
    },
  });
  assert.deepEqual((await old.gapNotesOpen({ date: "2026-12-01", pin: "0845" })).reason, "unsupported");
});

test("gap note daily path accepts only canonical YYYYMMDD stems", () => {
  assert.equal(helpers.gapNoteDateFromDailyPath("2026/20261201.md"), "2026-12-01");
  assert.equal(helpers.gapNoteDateFromDailyPath("20261201.md"), "2026-12-01");
  assert.equal(helpers.gapNoteDateFromDailyPath("2026/20261201_poms.md"), null);
  assert.equal(helpers.gapNoteDateFromDailyPath("2026/20261201_done.md"), null);
  assert.equal(helpers.gapNoteDateFromDailyPath("projects/notes.md"), null);
  assert.equal(helpers.gapNoteDateFromDailyPath(null), null);
  assert.equal(helpers.gapNoteDateFromDailyPath("2026/20261340.md"), null);
});

function claimEditor(lines, line) {
  return {
    getCursor: () => ({ line, ch: 2 }),
    getValue: () => lines.join("\n"),
  };
}

function claimView(path) {
  return { file: { path } };
}

const CLAIM_LINES = ["## Gaps", "- **0835**", "- **0900** lunch with Sam"];

test("gap note row precheck gates daily notes and bold rows", () => {
  assert.deepEqual(
    helpers.gapNoteRowClaimPrecheck(claimEditor(CLAIM_LINES, 1), claimView("2026/20261201.md")),
    { date: "2026-12-01", line: 2 },
  );
  assert.equal(helpers.gapNoteRowClaimPrecheck(claimEditor(CLAIM_LINES, 0), claimView("2026/20261201.md")), null);
  assert.equal(helpers.gapNoteRowClaimPrecheck(claimEditor(CLAIM_LINES, 1), claimView("projects/notes.md")), null);
  assert.equal(helpers.gapNoteRowClaimPrecheck(claimEditor(["- [ ] task"], 0), claimView("2026/20261201.md")), null);
  assert.equal(helpers.gapNoteRowClaimPrecheck(null, claimView("2026/20261201.md")), null);
  assert.equal(helpers.gapNoteRowClaimPrecheck(claimEditor(CLAIM_LINES, 1), null), null);
});

function claimReport() {
  return {
    schema_version: 1,
    ok: true,
    date: "2026-12-01",
    day_span: {
      segments: [
        { kind: "session", name: "MEET", start: "08:05", end: "08:35", clock: "worked", hue: null },
        { kind: "gap", start: "08:35", end: "09:10", minutes: 35 },
        { kind: "session", name: "BUILD", start: "09:10", end: "09:40", clock: "worked", hue: null },
      ],
    },
    gaps: [
      {
        start: "08:35",
        end: "09:10",
        minutes: 35,
        display: "35m",
        open: false,
        noteworthy: true,
        notes: [{ at: "09:00", text: "lunch with Sam", line: 3, start: "08:35", end: "09:10", minutes: 35 }],
        empty: { at: "08:35", line: 2 },
      },
    ],
    covered: [{ at: "10:00", text: "covered note", line: 4 }],
    outside: [{ at: "07:00", text: "early note", line: 5, reason: "before_span" }],
    stale_empty: [{ at: "11:00", line: 6, reason: "covered" }],
  };
}

test("gap note list decode accepts the v1 report and rejects the rest", () => {
  const report = claimReport();
  assert.equal(helpers.gapNoteListDecodeReport(JSON.stringify(report), "").ok, true);
  assert.deepEqual(helpers.gapNoteListDecodeReport(JSON.stringify(report), "").report.gaps.length, 1);
  assert.equal(helpers.gapNoteListDecodeReport("not json", "boom").code, "bad-json");
  assert.equal(helpers.gapNoteListDecodeReport(JSON.stringify({ schema_version: 2, ok: true }), "").code, "schema-mismatch");
  assert.equal(helpers.gapNoteListDecodeReport(JSON.stringify({ schema_version: 1, ok: false, error: { code: "nope", message: "no" } }), "").code, "nope");
  assert.equal(helpers.gapNoteListDecodeReport(JSON.stringify({ schema_version: 1, ok: true }), "").code, "bad-shape");
});

test("gap note claim match resolves notes, bullets, and refusals by line", () => {
  const report = claimReport();
  const empty = helpers.gapNoteClaimMatchReport(report, 2);
  assert.equal(empty.kind, "empty");
  assert.equal(empty.pin, "0835");
  assert.equal(empty.gap.start, "08:35");
  const note = helpers.gapNoteClaimMatchReport(report, 3);
  assert.equal(note.kind, "note");
  assert.equal(note.pin, "0900");
  assert.equal(note.text, "lunch with Sam");
  assert.equal(note.gap.display, "35m");
  assert.equal(helpers.gapNoteClaimMatchReport(report, 6).kind, "stale");
  assert.equal(helpers.gapNoteClaimMatchReport(report, 6).reason, "covered");
  assert.equal(helpers.gapNoteClaimMatchReport(report, 4).kind, "covered");
  assert.equal(helpers.gapNoteClaimMatchReport(report, 5).kind, "outside");
  assert.equal(helpers.gapNoteClaimMatchReport(report, 7), null);
  assert.equal(helpers.gapNoteClaimMatchReport(null, 2), null);
});

test("gap note gap context carries neighbours for the mini-ribbon", () => {
  const report = claimReport();
  const context = helpers.gapNoteGapContext(report, report.gaps[0]);
  assert.equal(context.start, "08:35");
  assert.equal(context.before.name, "MEET");
  assert.equal(context.after.name, "BUILD");
  assert.equal(helpers.gapNoteGapContext(report, { start: "nope" }), null);
  assert.equal(helpers.gapNoteGapContext({ gaps: [] }, report.gaps[0]).before, undefined);
});

function unnotedGapReport() {
  const report = claimReport();
  report.gaps = [
    {
      start: "10:00",
      end: "10:40",
      minutes: 40,
      display: "40m",
      open: false,
      noteworthy: true,
      notes: [],
    },
    report.gaps[0],
  ];
  return report;
}

test("gap note pin match joins geometry and exact-pin text", () => {
  const unnoted = helpers.gapNoteMatchReportPin(unnotedGapReport(), "1000");
  assert.equal(unnoted.gap.start, "10:00");
  assert.equal(unnoted.gap.display, "40m");
  assert.equal(unnoted.text, "");
  const report = claimReport();
  const mid = helpers.gapNoteMatchReportPin(report, "0900");
  assert.equal(mid.gap.start, "08:35");
  assert.equal(mid.text, "lunch with Sam");
  const other = helpers.gapNoteMatchReportPin(report, "0840");
  assert.equal(other.gap.start, "08:35");
  assert.equal(other.text, "");
  const empty = helpers.gapNoteMatchReportPin(report, "0835");
  assert.equal(empty.gap.start, "08:35");
  assert.equal(empty.text, "");
  assert.equal(helpers.gapNoteMatchReportPin(report, "1200"), null);
  assert.equal(helpers.gapNoteMatchReportPin(null, "0835"), null);
  assert.equal(helpers.gapNoteMatchReportPin({ gaps: "nope" }, "0835"), null);
  assert.equal(helpers.gapNoteMatchReportPin(report, "9999"), null);
});

function captureOpenedCard() {
  const opened = [];
  const proto = helpers.GapNoteModal.prototype;
  const original = proto.open;
  proto.open = function openCaptured() {
    opened.push(this);
    return original.apply(this, arguments);
  };
  return {
    opened,
    restore() {
      proto.open = original;
    },
  };
}

test("gapNotes.open resolves a bare pin into kicker, ribbon, and prefill", async () => {
  const capture = captureOpenedCard();
  try {
    const host = mixinHost({
      gapNotesSupport: { checked: true, supported: true },
      async gapNotesSpawnFetch(args) {
        assert.deepEqual(args, ["gaps", "list", "-D", "2026-12-01", "-f", "json"]);
        return { ok: true, report: claimReport() };
      },
    });
    const result = await host.gapNotesOpen({ date: "2026-12-01", pin: "0900" });
    assert.equal(result.ok, true);
    assert.equal(capture.opened.length, 1);
    const modal = capture.opened[0];
    assert.match(textOf(modal.contentEl), /GAP · 08:35–09:10 · 35m/);
    assert.match(textOf(modal.contentEl), /MEET.*BUILD/);
    assert.equal(modal.inputEl.value, "lunch with Sam");
    assert.doesNotMatch(textOf(modal.contentEl), /record it x=~/);
    modal.close();
  } finally {
    capture.restore();
  }
});

test("gapNotes.open keeps the bare pin kicker when the list fetch fails", async () => {
  const capture = captureOpenedCard();
  try {
    const host = mixinHost({
      gapNotesSupport: { checked: true, supported: true },
      async gapNotesSpawnFetch() {
        return { ok: false, code: "bad-json", message: "boom" };
      },
    });
    const result = await host.gapNotesOpen({ date: "2026-12-01", pin: "0845" });
    assert.equal(result.ok, true);
    assert.equal(capture.opened.length, 1);
    const modal = capture.opened[0];
    assert.match(textOf(modal.contentEl), /GAP · 08:45/);
    assert.doesNotMatch(textOf(modal.contentEl), /08:45–/);
    assert.equal(modal.inputEl.value || "", "");
    modal.close();
  } finally {
    capture.restore();
  }
});

test("gapNotes.open skips the list fetch when context is already supplied", async () => {
  const capture = captureOpenedCard();
  let fetches = 0;
  try {
    const host = mixinHost({
      gapNotesSupport: { checked: true, supported: true },
      async gapNotesSpawnFetch() {
        fetches += 1;
        throw new Error("must not spawn");
      },
    });
    const result = await host.gapNotesOpen({
      date: "2026-12-01",
      pin: "0845",
      initialText: "already here",
      gap: { start: "08:35", end: "09:10", display: "35m", minutes: 35 },
    });
    assert.equal(result.ok, true);
    assert.equal(fetches, 0);
    assert.equal(capture.opened.length, 1);
    assert.equal(capture.opened[0].inputEl.value, "already here");
    capture.opened[0].close();
  } finally {
    capture.restore();
  }
});

function claimHost({ report, opened = [], notices = null } = {}) {
  const host = Object.assign(Object.create(helpers.BobLedgerToolsGapNoteCardMixin.prototype), {
    app: stubApp(),
    gapNotesSupport: { checked: true, supported: true },
    logHistoryIsDesktop: () => true,
    async gapNotesSpawnFetch() {
      return { ok: true, report };
    },
    async gapNotesOpen(args) {
      opened.push(args);
      return { ok: true };
    },
  });
  return host;
}

test("gapNotes.claimGapRow opens the card for a needs-note bullet", async () => {
  const opened = [];
  const host = claimHost({ report: claimReport(), opened });
  const claimed = await host.gapNoteClaimRow(claimEditor(CLAIM_LINES, 1), claimView("2026/20261201.md"));
  assert.equal(claimed, true);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].date, "2026-12-01");
  assert.equal(opened[0].pin, "0835");
  assert.equal(opened[0].gap.display, "35m");
});

test("gapNotes.claimGapRow opens the card prefilled for an authored note", async () => {
  const opened = [];
  const host = claimHost({ report: claimReport(), opened });
  const claimed = await host.gapNoteClaimRow(claimEditor(CLAIM_LINES, 2), claimView("2026/20261201.md"));
  assert.equal(claimed, true);
  assert.equal(opened.length, 1);
  assert.equal(opened[0].pin, "0900");
  assert.equal(opened[0].initialText, "lunch with Sam");
});

test("gapNotes.claimGapRow notices stale rows and falls through elsewhere", async () => {
  TestNotice.messages.length = 0;
  const staleLines = [...CLAIM_LINES, "- filler", "- filler", "- **1100**"];
  const host = claimHost({ report: claimReport() });
  assert.equal(await host.gapNoteClaimRow(claimEditor(staleLines, 5), claimView("2026/20261201.md")), true);
  assert.ok(TestNotice.messages.some((message) => message.includes("stale (covered)")));
  const covered = claimHost({ report: claimReport() });
  assert.equal(await covered.gapNoteClaimRow(claimEditor([...CLAIM_LINES, "- **1000** x"], 3), claimView("2026/20261201.md")), true);
  assert.ok(TestNotice.messages.some((message) => message.includes("inside a session")));
  const miss = claimHost({ report: claimReport() });
  const missLines = ["## Gaps", "- **0835**", "- **0900** lunch", "- **1000** x", "- **0700** y", "- **1100**", "- **2359**"];
  assert.equal(await miss.gapNoteClaimRow(claimEditor(missLines, 6), claimView("2026/20261201.md")), false);
  assert.equal(await miss.gapNoteClaimRow(claimEditor(CLAIM_LINES, 1), claimView("projects/notes.md")), false);
});

test("gapNotes.claimGapRow api entry resolves false without a bob", async () => {
  const host = claimHost({ report: claimReport() });
  host.gapNotesSupport = { checked: true, supported: false };
  host.gapNotesSpawnFetch = async () => { throw new Error("must not spawn"); };
  assert.equal(await host.gapNoteClaimRow(claimEditor(CLAIM_LINES, 1), claimView("2026/20261201.md")), false);
});

test("gap note picker orders needs-note and unnoted gaps before noted ones", () => {
  const items = helpers.gapNotePickerItems(claimReport());
  assert.equal(items.length, 1);
  assert.equal(items[0].status, "needs-note");
  assert.equal(items[0].pin, "0835");
  assert.match(items[0].label, /needs a note/);
  const mixed = {
    gaps: [
      { start: "10:00", end: "10:30", minutes: 30, display: "30m", open: false, notes: [{ at: "10:00", text: "done" }] },
      { start: "08:35", end: "09:10", minutes: 35, display: "35m", open: false, notes: [], empty: { at: "08:35", line: 2 } },
      { start: "09:30", end: "09:50", minutes: 20, display: "20m", open: false, notes: [] },
      { start: "12:00", end: "12:30", minutes: 30, display: "30m", open: true, notes: [] },
    ],
  };
  const ordered = helpers.gapNotePickerItems(mixed);
  assert.deepEqual(ordered.map((item) => item.status), ["needs-note", "unnoted", "noted"]);
  assert.equal(ordered[1].pin, "0930");
  assert.equal(ordered[2].noteText, "done");
  assert.deepEqual(helpers.gapNotePickerItems(null), []);
});

test("gap note picker filters by pin and text", () => {
  const item = { pin: "0835", label: "08:35–09:10 · 35m · needs a note" };
  assert.equal(helpers.gapNotePickerMatches(item, ""), true);
  assert.equal(helpers.gapNotePickerMatches(item, "0835"), true);
  assert.equal(helpers.gapNotePickerMatches(item, "needs"), true);
  assert.equal(helpers.gapNotePickerMatches(item, "lunch"), false);
});

test("gap note picker keyboard moves, filters, and chooses", async () => {
  const opened = [];
  const app = stubApp();
  const modal = new helpers.GapNotePickerModal(app, {
    async gapNotesOpen(args) {
      opened.push(args);
      return { ok: true };
    },
  }, { date: "2026-12-01", items: helpers.gapNotePickerItems(claimReport()) });
  modal.open();
  assert.match(textOf(modal.contentEl), /needs a note/);
  modal.handlePickerKey({ key: "ArrowDown", target: modal.inputEl, preventDefault() {}, stopPropagation() {} });
  assert.equal(modal.selected, 0);
  modal.handlePickerKey({ key: "Enter", target: modal.inputEl, preventDefault() {}, stopPropagation() {} });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(opened.length, 1);
  assert.equal(opened[0].pin, "0835");
  assert.equal(modal.isOpen, false);
});

test("gap note picker escape, q, and ctrl+[ close without opening", async () => {
  const opened = [];
  const plugin = {
    async gapNotesOpen(args) {
      opened.push(args);
      return { ok: true };
    },
  };
  for (const event of [
    { key: "Escape", target: null, preventDefault() {}, stopPropagation() {} },
    { key: "q", target: null, preventDefault() {}, stopPropagation() {} },
    { key: "[", code: "BracketLeft", ctrlKey: true, target: null, preventDefault() {}, stopPropagation() {} },
  ]) {
    const modal = new helpers.GapNotePickerModal(stubApp(), plugin, { date: "2026-12-01", items: helpers.gapNotePickerItems(claimReport()) });
    modal.open();
    modal.handlePickerKey(event);
    assert.equal(modal.isOpen, false);
  }
  assert.equal(opened.length, 0);
});

test("gap note picker date falls back to today outside daily notes", () => {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  assert.equal(helpers.gapNotePickerDateForView({}, { file: { path: "2026/20261201.md" } }), "2026-12-01");
  assert.equal(helpers.gapNotePickerDateForView({}, { file: { path: "projects/notes.md" } }), today);
  assert.equal(helpers.gapNotePickerDateForView({}, null), today);
});
