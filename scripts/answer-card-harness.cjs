// The Answer Card over a stub DOM and a stub bob, for the tests of its keys
// (docs/question-tasks.md, "The Answer Card").
"use strict";
require("./hermetic-bob-env.cjs");
const Module = require("node:module");
const dom = require("./modal-harness.cjs");
const { ElementStub, ModalStub, click, pressKey } = dom;

global.document = {
  createElement: (tag) => new ElementStub({ tag }),
  get activeElement() { return dom.activeElement; },
};
const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {}, MarkdownRenderer: { render: () => Promise.resolve() }, Modal: ModalStub, Notice: class {},
      Platform: { isDesktopApp: true }, Plugin: class {}, normalizePath: (value) => value, parseYaml: JSON.parse,
    };
  }
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") {
    return { EditorView: { updateListener: { of: (fn) => ({ fn }) } }, keymap: { of: (value) => value } };
  }
  return originalLoad.call(this, request, ...rest);
};
const { helpers } = require("../plugins/bob-ledger-tools/main.js");
Module._load = originalLoad;

const DIGEST = `sha256:${"4".repeat(64)}`;
const DEV = { link: "[[dev]]", note: "dev.md", title: "Dev", kind: "area", area: "Dev", records: 2 };
const BOB = { link: "[[bob]]", note: "bob.md", title: "Bob", kind: "project", area: "Dev", records: 1 };
const HOME = { link: "[[home]]", note: "areas/home.md", title: "🏠 The house", kind: "area", area: "🏠 The house", records: 0 };
const INBOX = "mac_inbox is an inbox note — pick an area or a root project";
const asRoot = ({ link, note, title }, source) => ({ link, note, title, source });
const HELD = {
  text: "Run the pair command.", source: "task", stamp: "2026-12-23 19:30", signer: "athena.k3",
  details: [{ depth: 1, text: "Pairing is per device." }, { depth: 2, text: "Even phones." }],
};

// A bob that answers like `bob questions file -d`, over one question.
function fakeBob(options = {}) {
  const bob = {
    calls: [], answer: HELD, digest: DIGEST, roots: [DEV, BOB, HOME], root: asRoot(DEV, "task"), problem: null,
    difference: null, taken: null, action: "create", failure: null,
    ...options,
  };
  bob.ask = async (request) => {
    bob.calls.push(request);
    if (bob.failure) return { ok: false, ...bob.failure };
    if (request.expect && request.expect !== bob.digest) {
      return { ok: false, code: "digest_mismatch", message: "The answer changed since you read it." };
    }
    const text = request.answer || (bob.difference ? bob.difference.record : bob.answer?.text);
    const named = bob.roots.find((root) => root.link === request.root);
    if (request.root && !named) return { ok: false, code: "record_root_missing", message: "No such root." };
    const root = named ? asRoot(named, "input") : bob.root;
    const missing = [];
    if (!text || (bob.difference && !request.answer)) missing.push("answer");
    if (!root) missing.push("root");
    const taken = bob.taken && (!request.title || bob.taken.titles.includes(request.title)) ? bob.taken.path : null;
    if (taken) missing.push("title");
    return {
      ok: true,
      report: {
        ok: true,
        question: {
          locator: "sase_bob.md#^pair", title: "How do I pair the gateway?", note: "sase_bob.md",
          answer: bob.answer && { text: bob.answer.text, digest: bob.digest },
        },
        ...(bob.guard && { guard: bob.guard }),
        form: {
          ready: !missing.length, missing, difference: bob.difference,
          answer: text ? { ...HELD, details: bob.answer?.details || [], text, source: request.answer ? "input" : bob.difference ? "record" : "task" } : null,
          root, root_problem: root ? null : bob.problem, roots: bob.roots,
          record: { action: bob.action, title: "How do I pair the gateway?", path: taken ? null : "question/pair.md", taken_by: taken },
          files: [{ path: "question/pair.md", action: "create" }],
        },
      },
    };
  };
  // `bob questions decline -d`.
  bob.declines = [];
  bob.askDecline = async (request) => {
    bob.declines.push(request);
    if (bob.declineFailure) return { ok: false, ...bob.declineFailure };
    if (request.expect && request.expect !== bob.digest) {
      return { ok: false, code: "digest_mismatch", message: "The answer changed since you read it." };
    }
    return {
      ok: true,
      report: {
        ok: true,
        question: {
          locator: "sase_bob.md#^pair", title: "How do I pair the gateway?", note: "sase_bob.md",
          answer: bob.answer && { ...bob.answer, digest: bob.digest },
        },
        note_edit: { path: "sase_bob.md", line: 1, before: ["a"], after: ["b"] },
      },
    };
  };
  return bob;
}

// Holds bob's replies back until `release` is called.
function hold(ask) {
  const waiting = [];
  const held = (request) => new Promise((resolve) => waiting.push(async () => resolve(await ask(request))));
  held.release = async () => {
    for (const reply of waiting.splice(0)) await reply();
    await settle();
  };
  return held;
}

const NO_ANSWER = { answer: null, digest: "none" };
const NO_ROOT = { root: null, problem: INBOX };
const settle = () => new Promise((resolve) => setImmediate(resolve));

async function open(bob, options = {}) {
  const results = [];
  const modal = new helpers.AnswerCardModal({ plugins: { plugins: options.plugins || {} } }, {
    locator: "sase_bob:pair", drafts: new Map(), today: () => "2026-12-23", ask: bob.ask,
    onSettle: (result) => results.push(result), ...options,
  });
  modal.scope = { register(_modifiers, _key, fn) { this.fn = fn; return this; }, unregister() { this.fn = null; } };
  modal.open();
  await settle();
  const card = {
    modal, results,
    field: (name) => modal.fields.get(name),
    focus: () => modal.focusedField() || [...modal.actions.keys()].find((el) => el === dom.activeElement)?.labelEl?.textContent || null,
    press: async (key, modifiers) => {
      const event = pressKey(modal, key, modifiers);
      await settle();
      return event;
    },
    type: async (text, el = dom.activeElement) => {
      el.value = text;
      for (const listener of el._listeners.input || []) listener({ target: el });
      await settle();
    },
    message: () => (modal.messageEl.hidden ? "" : modal.messageEl.textContent),
    problem: () => (modal.problemEl.hidden ? "" : modal.problemEl.textContent),
    rows: () => (modal.rootListEl.hidden ? [] : modal.rootListEl.children.map((row) =>
      (row.classes.includes("is-selected") ? "> " : "") + (row.textContent || row.children.map((el) => el.textContent).join(" | ")))),
  };
  return card;
}

// The API over a scripted `bob`: which editors are saved, and what bob is run
// with.
function makeApi(reply) {
  const saved = [];
  const runs = [];
  const plugin = Object.create(helpers.BobLedgerToolsAnswerCardMixin.prototype);
  const leaf = (path) => ({ view: { file: { path }, save: async () => saved.push(path) } });
  Object.assign(plugin, {
    app: { workspace: { getLeavesOfType: () => ["a/sase_bob.md", "sase_bob_2.md", "question.md"].map(leaf) } },
    apiStatsBobPath: () => ({ path: "/bin/bob", source: "test" }),
    statsVaultBasePath: () => "/vault",
    answerCardExecFile: (file, args, options, done) => {
      runs.push({ file, args, vault: options.env.BOB_DIR });
      done(null, JSON.stringify(reply()), "");
    },
  });
  return { plugin, api: plugin.answerCardApi(), saved, runs };
}

module.exports = {
  BOB, DEV, DIGEST, HELD, HOME, INBOX, NO_ANSWER, NO_ROOT,
  asRoot, dom, fakeBob, helpers, hold, makeApi, open, settle,
};
