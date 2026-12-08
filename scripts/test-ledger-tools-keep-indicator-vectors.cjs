// Keep indicator conformance vectors (bob-cli `docs/gkeep.md` K1–K14).
//
// Pins keepInboxViewModel to bob's keep.indicator rule: visibility, tone,
// count, and lines[0]. Tests pin TZ=UTC so local Clock::hhmm matches the
// table. Inbox is off (tasksReady: false) so only the Keep segment speaks.
process.env.TZ = "UTC";

const assert = require("node:assert/strict");
const Module = require("node:module");
const test = require("node:test");

class TestPlugin {
  constructor(app) {
    this.app = app;
  }
}

class TestMarkdownView {}

const originalLoad = Module._load;
Module._load = function loadWithObsidianStubs(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: TestMarkdownView,
      Notice: class {},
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

let LedgerToolsPlugin;
try {
  LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
} finally {
  Module._load = originalLoad;
}

const { keepInboxViewModel } = LedgerToolsPlugin.helpers;

const NOW = new Date("2026-10-31T14:30:00Z");
const CHECKED_1426 = "2026-10-31T14:26:00Z";
const CHECKED_1402 = "2026-10-31T14:02:00Z";
const SINCE_1405 = "2026-10-31T14:05:00Z";
const NEXT_1445 = "2026-10-31T14:45:00Z";
const AGO_25H = "2026-10-30T13:30:00Z";
const AGO_30H = "2026-10-30T08:30:00Z";
const FUTURE_10M = "2026-10-31T14:40:00Z";

function pull(total, freshNew, links, revised, pending) {
  return { total, new: freshNew, links, revised, pending };
}

function stays(pinned, shared, empty) {
  return { pinned, shared, empty };
}

function error(since, message, kind = "network") {
  return { kind, message, hint: "", since, failures: 1 };
}

function report(keepOverrides, topOverrides = {}) {
  return {
    schema_version: 1,
    ok: true,
    configured: true,
    keep: {
      state: "ok",
      verified: true,
      stale: false,
      in_flight: false,
      busy: false,
      checked_at: null,
      next_check_at: null,
      source: "status",
      pull: null,
      stays: null,
      error: null,
      ...keepOverrides,
    },
    inbox: { path: "gkeep_inbox.md", exists: true, open: 0 },
    ...topOverrides,
  };
}

const CASES = [
  {
    id: "K1",
    status: report(
      { state: "unconfigured", verified: false },
      { configured: false },
    ),
    show: false,
    tone: null,
    count: null,
    firstLine: null,
  },
  {
    id: "K2",
    status: report({ state: "unverified", verified: false }),
    show: false,
    tone: null,
    count: null,
    firstLine: null,
  },
  {
    id: "K3",
    status: report({
      state: "offline",
      verified: false,
      error: error(SINCE_1405, "down"),
    }),
    show: false,
    tone: null,
    count: null,
    firstLine: null,
  },
  {
    id: "K4",
    status: report({
      state: "ok",
      verified: true,
      stale: false,
      checked_at: CHECKED_1426,
      pull: pull(3, 1, 1, 0, 1),
      stays: stays(1, 0, 0),
    }),
    show: true,
    tone: "fresh",
    count: 3,
    firstLine: "Google Keep · 3 notes to pull",
  },
  {
    id: "K5",
    status: report({
      state: "ok",
      verified: true,
      stale: false,
      checked_at: CHECKED_1426,
      pull: pull(1, 1, 0, 0, 0),
    }),
    show: true,
    tone: "fresh",
    count: 1,
    firstLine: "Google Keep · 1 note to pull",
  },
  {
    id: "K6",
    status: report({
      state: "ok",
      verified: true,
      stale: false,
      checked_at: CHECKED_1426,
      pull: pull(0, 0, 0, 0, 0),
      stays: stays(1, 0, 0),
    }),
    show: false,
    tone: null,
    count: null,
    firstLine: null,
  },
  {
    id: "K7",
    status: report({
      state: "ok",
      verified: true,
      stale: false,
      checked_at: AGO_25H,
      pull: pull(3, 1, 1, 0, 1),
    }),
    show: false,
    tone: null,
    count: null,
    firstLine: null,
  },
  {
    id: "K8",
    status: report({
      state: "ok",
      verified: true,
      stale: true,
      checked_at: CHECKED_1402,
      pull: pull(3, 1, 1, 0, 1),
      stays: stays(1, 0, 0),
    }),
    show: true,
    tone: "stale",
    count: 3,
    firstLine: "Google Keep · 3 notes to pull, as of 14:02",
  },
  {
    id: "K9",
    status: report({
      state: "offline",
      verified: true,
      stale: true,
      checked_at: CHECKED_1402,
      next_check_at: NEXT_1445,
      pull: pull(2, 1, 1, 0, 0),
      error: error(SINCE_1405, "down"),
    }),
    show: true,
    tone: "stale",
    count: 2,
    firstLine: "Google Keep · 2 notes to pull, as of 14:02",
    contains: ["Offline since 14:05 · next try about 14:45"],
  },
  {
    id: "K10",
    status: report({
      state: "offline",
      verified: true,
      stale: true,
      checked_at: CHECKED_1402,
      next_check_at: NEXT_1445,
      pull: pull(0, 0, 0, 0, 0),
      error: error(SINCE_1405, "down"),
    }),
    show: false,
    tone: null,
    count: null,
    firstLine: null,
  },
  {
    id: "K11",
    status: report({
      state: "auth",
      verified: true,
      stale: false,
      error: error(CHECKED_1402, "credentials rejected", "auth"),
    }),
    show: true,
    tone: "signin",
    count: null,
    firstLine: "Google Keep sign-in expired",
  },
  {
    id: "K12",
    status: report({
      state: "rate_limited",
      verified: true,
      stale: true,
      checked_at: AGO_30H,
      pull: pull(4, 4, 0, 0, 0),
      error: error(AGO_30H, "slow down"),
    }),
    show: false,
    tone: null,
    count: null,
    firstLine: null,
  },
  {
    id: "K13",
    status: report({
      state: "locked",
      verified: true,
      stale: true,
      checked_at: CHECKED_1402,
      pull: pull(2, 1, 1, 0, 0),
      error: error(CHECKED_1402, "passphrase required", "locked"),
    }),
    show: true,
    tone: "stale",
    count: 2,
    firstLine: "Google Keep · 2 notes to pull, as of 14:02",
    contains: [
      "Can't read the Keep token without a passphrase prompt",
      "Run bob gkeep list in a terminal once to unlock",
    ],
  },
  {
    id: "K14",
    status: report({
      state: "ok",
      verified: true,
      stale: false,
      checked_at: FUTURE_10M,
      pull: pull(3, 1, 1, 0, 1),
    }),
    show: false,
    tone: null,
    count: null,
    firstLine: null,
  },
];

test("K1 through K14 pin keepInboxViewModel to bob's keep.indicator table", () => {
  assert.deepEqual(
    CASES.map((item) => item.id),
    [
      "K1", "K2", "K3", "K4", "K5", "K6", "K7", "K8", "K9", "K10",
      "K11", "K12", "K13", "K14",
    ],
  );
  for (const item of CASES) {
    const view = keepInboxViewModel({
      status: { ok: true, report: item.status },
      now: NOW,
      tasksReady: false,
    });
    const keep = view.keep;
    assert.equal(keep.visible, item.show, `${item.id} visible`);
    assert.equal(
      keep.tone,
      item.tone === null ? "hidden" : item.tone,
      `${item.id} tone`,
    );
    if (item.count === null) {
      assert.equal(keep.text, "", `${item.id} empty count text`);
    } else {
      assert.equal(keep.text, String(item.count), `${item.id} count text`);
    }
    const firstLine = String(keep.tooltip || "").split("\n")[0] || "";
    if (item.firstLine) {
      assert.equal(firstLine, item.firstLine, `${item.id} lines[0]`);
    }
    for (const snippet of item.contains || []) {
      assert.ok(
        String(keep.tooltip || "").includes(snippet),
        `${item.id} missing ${JSON.stringify(snippet)}`,
      );
    }
  }
});
