// Unit and stage-UI tests for Task Card Delegate (agent_card.delegate):
// default-off switch, single-open-unbound eligibility, preview CLI args & binary
// resolution, fail-closed preview responses, gh_* suppression, modal banner &
// shortcuts, single undoable preset commit, and cancel/late-reply cancellation.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const test = require("node:test");
const { ElementStub, ModalStub, click, defer, flushDeferred, pressKey } = require("./modal-harness.cjs");

global.window = { setTimeout: defer };

const openedModals = [];
const notices = [];
const originalLoad = Module._load;
Module._load = function loadWithModalHarness(request, parent, isMain) {
  if (request === "obsidian") {
    return {
      MarkdownView: class {},
      Modal: class extends ModalStub {
        constructor(app) {
          super(app);
          openedModals.push(this);
        }
      },
      Notice: class {
        constructor(message) {
          notices.push(String(message));
        }
      },
      Plugin: class {},
      parseYaml: (text) => {
        const match = /^agent_card:\s*\n\s+delegate:\s*(true|false|"true")\s*$/m.exec(
          String(text || ""),
        );
        if (!match) return {};
        return {
          agent_card: {
            delegate: match[1] === "true" ? true : match[1] === "false" ? false : "true",
          },
        };
      },
    };
  }
  if (request === "@codemirror/state") {
    return { Prec: { highest: (value) => value } };
  }
  if (request === "@codemirror/view") {
    return { EditorView: class {} };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const NavigationHotkeysPlugin = require("../plugins/bob-navigation-hotkeys/main.js");
const { helpers } = NavigationHotkeysPlugin;
Module._load = originalLoad;

const {
  BulletPropertyPickerModal,
  orderedTaskCardRows,
  planTaskCard,
  resolveTaskCardKey,
  taskCardDelegateBanner,
  taskCardDelegateEnabled,
  taskCardDelegateFindSaseExecutable,
  taskCardDelegatePlanTagEdit,
  taskCardDelegatePreviewArgs,
  taskCardDelegateSafeProject,
  runTaskCardDelegatePreview,
  parseTaskCardDelegatePreviewResponse,
  validateBulletPropertyConfig,
} = helpers;

const ROOT = path.resolve(__dirname, "..");
const DOCS = path.join(ROOT, "docs");
const BASE_DATE = new Date(2026, 11, 17);

function buildConfig() {
  const config = validateBulletPropertyConfig({
    properties: [
      { name: "scheduled", values: "date" },
      { name: "dependsOn", values: "local_task_id" },
    ],
  });
  assert.ok(config);
  return config;
}

function freshnessApi() {
  return {
    setRefreshLine() {},
    config() {
      return { interval: 7 };
    },
  };
}

function makeCardModel(overrides = {}) {
  const line = overrides.lineText ?? "- [ ] #task Ship widget [scheduled:: 2026-12-18] ^ship";
  return planTaskCard({
    config: buildConfig(),
    content: overrides.content ?? line,
    cursorLine: 0,
    lineText: line,
    filePath: "inbox.md",
    propertyContext: { isObsidianTask: true },
    baseDate: BASE_DATE,
    freshnessApi: freshnessApi(),
    ...overrides,
  });
}

function makePreviewJson(overrides = {}) {
  return JSON.stringify({
    schema_version: 1,
    command: "preview",
    ok: true,
    route: { project: "Bob CLI", via: "tag", note: "Projects/Bob CLI.md" },
    visibility: "private",
    visibility_glyph: "🔒",
    destination_label: "→ Bob CLI 🔒",
    modes: {
      direct: { allowed: true, tag: "#agent", size: "small", visibility: "private", refusal: null },
      plan: { allowed: true, tag: "#agent_plan", size: "large", visibility: "private", refusal: null },
      research: { allowed: true, tag: "#agent_research", size: "medium", visibility: "private", refusal: null },
    },
    ...overrides,
  });
}

function collectText(node) {
  if (!node) return "";
  let out = node.textContent || "";
  for (const child of node.children || []) {
    out += " " + collectText(child);
  }
  return out;
}

function findByClass(node, className, hits = []) {
  if (!node) return hits;
  if ((node.className || "").split(/\s+/).includes(className)) {
    hits.push(node);
  }
  for (const child of node.children || []) {
    findByClass(child, className, hits);
  }
  return hits;
}

function createEditorStub(initialText) {
  let content = String(initialText || "");
  let cursor = { line: 0, ch: 0 };
  const writes = [];
  const offsetAt = (position) => {
    const lines = content.split("\n");
    const line = Math.max(0, Math.min(Number(position && position.line) || 0, lines.length - 1));
    const ch = Math.max(0, Number(position && position.ch) || 0);
    let offset = 0;
    for (let index = 0; index < line; index += 1) offset += lines[index].length + 1;
    return Math.min(content.length, offset + ch);
  };
  return {
    editor: {
      getValue: () => content,
      getLine: (index) => content.split("\n")[index] ?? null,
      lineCount: () => content.split("\n").length,
      getCursor: () => ({ ...cursor }),
      setCursor(line, ch) {
        cursor = line && typeof line === "object" ? { line: line.line, ch: line.ch } : { line, ch };
      },
      transaction({ changes, selection }) {
        for (const { text, from, to } of changes.slice().reverse()) {
          content = content.slice(0, offsetAt(from)) + text + content.slice(offsetAt(to));
        }
        if (selection) cursor = selection.from;
        writes.push(content);
      },
      replaceRange(text, from, to) {
        const start = offsetAt(from);
        const end = offsetAt(to);
        content = `${content.slice(0, start)}${String(text || "")}${content.slice(end)}`;
        writes.push(content);
      },
    },
    getText: () => content,
    getWrites: () => writes,
  };
}

function openPickerHarness(options = {}) {
  openedModals.length = 0;
  notices.length = 0;
  const line = options.lineText || "- [ ] #task Ship widget [fresh:: 2026-12-17] ^ship";
  const initialContent = options.content || line;
  const editorStub = createEditorStub(initialContent);
  const filePath = options.filePath || "inbox.md";
  const file = { path: filePath, basename: path.basename(filePath, ".md") };
  const plugin = {
    app: {
      vault: {
        adapter: { getBasePath: () => "/vault" },
        getAbstractFileByPath: (target) => (target === filePath ? file : null),
        read: async () => editorStub.getText(),
        process: async () => editorStub.getText(),
      },
      metadataCache: { getFileCache: () => null },
      plugins: { plugins: {} },
    },
    getFreshnessApi: () => freshnessApi(),
    getVaultBasePath: () => "/vault",
    getOpenMarkdownEditorForPath: () => editorStub.editor,
    taskCardDelegateTestOptions: options.delegateTestOptions || {
      fsModule: {
        statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: 10 }),
        readFileSync: () => "agent_card:\n  delegate: true\n",
      },
      configPath: "/tmp/delegate-enabled-config.yml",
    },
  };
  const picker = new BulletPropertyPickerModal(
    plugin.app,
    plugin,
    editorStub.editor,
    { line: options.cursorLine || 0, ch: 0 },
    line,
    buildConfig(),
    {
      filePath,
      propertyContext: { isObsidianTask: true },
      baseDate: BASE_DATE,
      taskSession: options.taskSession || null,
      linkSession: options.linkSession || null,
    },
  );
  picker.taskCardDelegatePreviewRunner = options.previewRunner;
  if (typeof options.configurePicker === "function") {
    options.configurePicker(picker);
  }
  picker.open();
  flushDeferred();
  return { picker, plugin, editorStub };
}

test("agent_card.delegate defaults off and keeps the Task Card row and d unbound", () => {
  const defaultCard = makeCardModel();
  assert.equal(defaultCard.rows.find((row) => row.id === "delegate"), undefined);
  assert.equal(resolveTaskCardKey(defaultCard, { key: "d" }), null);
  assert.equal(resolveTaskCardKey(defaultCard, { key: "D" }), null);

  const fsConfig = (yaml) => ({
    fsModule: {
      statSync: () => ({ mtimeMs: 1, ctimeMs: 1, ino: 1, size: yaml.length }),
      readFileSync: () => yaml,
    },
    configPath: `/tmp/cfg-${yaml.length}-${yaml.indexOf("true")}.yml`,
  });
  assert.equal(taskCardDelegateEnabled(fsConfig("agent_card:\n  delegate: true\n")), true);
  assert.equal(taskCardDelegateEnabled(fsConfig("agent_card:\n  delegate: false\n")), false);
  assert.equal(taskCardDelegateEnabled(fsConfig('agent_card:\n  delegate: "true"\n')), false);
  assert.equal(taskCardDelegateEnabled({ fsModule: null }), false);
});

test("Delegate row enables only for a single open task without a bound agent link", () => {
  const open = makeCardModel({ delegateEnabled: true });
  const row = open.rows.find((item) => item.id === "delegate");
  assert.ok(row);
  assert.equal(row.enabled, true);
  assert.equal(orderedTaskCardRows(open).find((item) => item.id === "delegate").label, "Delegate…");
  assert.equal(orderedTaskCardRows(open).find((item) => item.id === "delegate").shortcut, "d");
  assert.deepEqual(resolveTaskCardKey(open, { key: "d" }), {
    type: "open-action",
    action: "delegate",
    rowId: "delegate",
    propertyName: "",
    targetCount: 1,
  });

  const closed = makeCardModel({ delegateEnabled: true, lineText: "- [x] #task Done task", content: "- [x] #task Done task" });
  const closedRow = closed.rows.find((item) => item.id === "delegate");
  assert.equal(closedRow.enabled, false);
  assert.match(closedRow.unavailableReason, /open task/i);
  assert.equal(resolveTaskCardKey(closed, { key: "d" }).type, "unavailable");

  const bound = makeCardModel({
    delegateEnabled: true,
    lineText: "- [ ] #task Work on bug [[agents/2026/sase-1|🤖 sase-1]] ^bug-1",
    content: "- [ ] #task Work on bug [[agents/2026/sase-1|🤖 sase-1]] ^bug-1",
  });
  const boundRow = bound.rows.find((item) => item.id === "delegate");
  assert.equal(boundRow.enabled, false);
  assert.match(boundRow.unavailableReason, /bound agent/i);

  const codeMention = makeCardModel({
    delegateEnabled: true,
    lineText: "- [ ] #task Mention `[[agents/2026/doc]]` [[notes/ref]]",
    content: "- [ ] #task Mention `[[agents/2026/doc]]` [[notes/ref]]",
  });
  assert.equal(codeMention.rows.find((item) => item.id === "delegate").enabled, true);

  const nonTask = makeCardModel({ delegateEnabled: true, lineText: "- Plain bullet", content: "- Plain bullet" });
  assert.equal(nonTask.rows.find((item) => item.id === "delegate").enabled, false);
  assert.match(nonTask.rows.find((item) => item.id === "delegate").unavailableReason, /task/i);

  const plainCheck = makeCardModel({ delegateEnabled: true, lineText: "- [ ] Plain checkbox", content: "- [ ] Plain checkbox" });
  assert.equal(plainCheck.rows.find((item) => item.id === "delegate").enabled, false);
  assert.match(plainCheck.rows.find((item) => item.id === "delegate").unavailableReason, /task/i);

  const counted = makeCardModel({
    delegateEnabled: true,
    content: "- [ ] #task One\n- [ ] #task Two",
    lineText: "- [ ] #task One",
    taskSession: {
      explicit: true,
      requestedCount: 2,
      targets: [
        { line: 0, rawLine: "- [ ] #task One", path: "inbox.md" },
        { line: 1, rawLine: "- [ ] #task Two", path: "inbox.md" },
      ],
    },
  });
  const countedRow = counted.rows.find((item) => item.id === "delegate");
  assert.equal(countedRow.enabled, false);
  assert.match(countedRow.unavailableReason, /one open task/i);
});

test("preview CLI args, binary lookup, env sanitization, and fail-closed errors", async () => {
  assert.deepEqual(
    taskCardDelegatePreviewArgs({ path: "notes/inbox.md", line: 4, blockId: "ship-it" }),
    ["bob", "preview", "--task", "notes/inbox.md#^ship-it", "-f", "json"],
  );
  assert.deepEqual(
    taskCardDelegatePreviewArgs({ path: "notes/inbox.md", line: 4, rawLine: "- [ ] Plain task" }),
    ["bob", "preview", "--note", "notes/inbox.md", "--line", "5", "-f", "json"],
  );

  const foundExe = taskCardDelegateFindSaseExecutable({
    home: "/home/tester",
    env: { PATH: "/custom/bin" },
    platform: "linux",
    pathModule: path,
    fsModule: {
      constants: { X_OK: 1 },
      statSync: (candidate) => ({ isFile: () => candidate === "/home/tester/.local/bin/sase" }),
      accessSync: () => {},
      realpathSync: (candidate) => candidate,
    },
  });
  assert.equal(foundExe, "/home/tester/.local/bin/sase");

  let seenCall = null;
  const readyState = await runTaskCardDelegatePreview(
    { path: "inbox.md", line: 2, rawLine: "- [ ] Ship ^ship", blockId: "ship", currentTag: "" },
    {
      saseBin: "/usr/local/bin/sase",
      vaultBasePath: "/vault/root",
      env: { DATE: "date", KEEP: "yes" },
      isMobile: false,
      execFile: (cmd, args, opts, cb) => {
        seenCall = { cmd, args, opts };
        cb(null, makePreviewJson(), "");
      },
    },
  );
  assert.equal(seenCall.cmd, "/usr/local/bin/sase");
  assert.deepEqual(seenCall.args, ["bob", "preview", "--task", "inbox.md#^ship", "-f", "json"]);
  assert.equal(seenCall.opts.env.NO_COLOR, "1");
  assert.equal(seenCall.opts.env.BOB_DIR, "/vault/root");
  assert.equal(Object.prototype.hasOwnProperty.call(seenCall.opts.env, "DATE"), false);
  assert.equal(readyState.status, "ready");
  assert.equal(taskCardDelegateBanner(readyState, "direct").text, "→ Bob CLI 🔒 · Private stores");

  const mobileState = await runTaskCardDelegatePreview(
    { path: "inbox.md", line: 0, rawLine: "- [ ] Ship" },
    { isMobile: true, execFile: () => { throw new Error("must not spawn on mobile"); } },
  );
  assert.equal(mobileState.status, "error");
  assert.equal(mobileState.errorCode, "desktop_required");

  const malformedState = await runTaskCardDelegatePreview(
    { path: "inbox.md", line: 0, rawLine: "- [ ] Ship" },
    { saseBin: "sase", isMobile: false, execFile: (_c, _a, _o, cb) => cb(null, "not json", "") },
  );
  assert.equal(malformedState.status, "error");

  const cliErrState = await runTaskCardDelegatePreview(
    { path: "inbox.md", line: 0, rawLine: "- [ ] Ship" },
    {
      saseBin: "sase",
      isMobile: false,
      execFile: (_c, _a, _o, cb) =>
        cb({ code: 1 }, JSON.stringify({ schema_version: 1, ok: false, error: { code: "no_vault", message: "No vault configured" } }), ""),
    },
  );
  assert.equal(cliErrState.status, "error");
  assert.equal(cliErrState.errorMessage, "No vault configured");
});

test("preview parser suppresses gh_* keys and fails closed on unknown visibility or refusals", () => {
  assert.equal(taskCardDelegateSafeProject("gh_sase-org__sase"), "");
  assert.equal(taskCardDelegateSafeProject("SASE"), "SASE");

  const rawKey = parseTaskCardDelegatePreviewResponse(
    makePreviewJson({ route: { project: "gh_bobs-org_bob-cli", via: "tag", note: "p.md" } }),
  );
  assert.equal(rawKey.rawKeyRejected, true);
  assert.equal(rawKey.project, "");
  assert.ok(rawKey.rows.every((row) => row.allowed === false));
  const rawBanner = taskCardDelegateBanner({ status: "ready", ...rawKey }, "direct");
  assert.equal(rawBanner.text.includes("gh_"), false);
  assert.equal(rawBanner.known, false);

  const pubMixed = parseTaskCardDelegatePreviewResponse(
    makePreviewJson({
      route: { project: "SASE", via: "tag", note: "SASE.md" },
      visibility: "public",
      modes: {
        direct: { allowed: false, tag: "#agent", size: "small", visibility: "public", refusal: { code: "public_blocked", message: "Needs confirmation for public repo" } },
        plan: { allowed: true, tag: "#agent_plan", size: "large", visibility: "public", refusal: null },
        research: { allowed: true, tag: "#agent_research", size: "medium", visibility: "unknown", refusal: null },
      },
    }),
  );
  assert.equal(pubMixed.rows[0].allowed, false);
  assert.equal(pubMixed.rows[0].refusalMessage, "Needs confirmation for public repo");
  assert.equal(pubMixed.rows[1].allowed, true);
  assert.equal(pubMixed.rows[2].allowed, false, "unknown visibility must fail closed");
  assert.equal(
    taskCardDelegateBanner({ status: "ready", ...pubMixed }, "plan").text,
    "→ SASE 🌐 · Public bead store",
  );
  assert.equal(
    taskCardDelegateBanner({ status: "ready", ...pubMixed }, "research").text,
    "→ SASE ? · Visibility unknown",
  );
});

test("every preset arms the plain tag, even on a line with conflicting legacy tags", () => {
  for (const mode of ["direct", "plan", "research"]) {
    for (const tags of ["", " #agent_plan", " #agent_research", " #agent #agent_plan #agent_research"]) {
      const target = {
        path: "inbox.md", line: 0,
        rawLine: "- [ ] #task Fix `#agent_plan` [fresh:: 2026-12-17]" + tags + " ^fix",
      };
      const result = taskCardDelegatePlanTagEdit({ target, mode });
      assert.equal(result.ok, true);
      assert.equal(result.alreadyPresent, false);
      assert.equal(result.plan[0].before, target.rawLine);
      assert.equal(result.plan[0].after, "- [ ] #task Fix `#agent_plan` [fresh:: 2026-12-17] #agent ^fix");
      const same = taskCardDelegatePlanTagEdit({ target: { ...target, rawLine: result.plan[0].after }, mode });
      assert.equal(same.alreadyPresent, true);
      assert.equal(same.plan.length, 0);
    }
  }
});

test("Delegate stage UI: loading gate, mode shortcuts, atomic write, and cancel/late-reply guards", async () => {
  let resolvePreview = null;
  let seenTarget = null;
  const { picker, editorStub } = openPickerHarness({
    lineText: "- [ ] #task Fix parser [fresh:: 2026-12-17] ^fix",
    previewRunner: (target) => {
      seenTarget = target;
      return new Promise((resolve) => {
        resolvePreview = resolve;
      });
    },
  });
  assert.equal(picker.stage, "task-card");
  pressKey(picker, "d");
  flushDeferred();
  assert.equal(picker.stage, "value");
  assert.ok(picker.taskCardDelegateStageState);
  assert.equal(seenTarget.path, "inbox.md");
  assert.equal(seenTarget.blockId, "fix");

  const bannerBefore = findByClass(picker.contentEl, "bob-task-card-delegate-banner")[0];
  assert.match(collectText(bannerBefore), /Checking destination…/);
  // Enter and number shortcuts must fail closed while still loading.
  pressKey(picker, "Enter");
  pressKey(picker, "2");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(editorStub.getWrites().length, 0, "loading refuses confirmation");

  resolvePreview(
    helpers.buildTaskCardDelegateReadyState(
      seenTarget,
      parseTaskCardDelegatePreviewResponse(
        makePreviewJson({
          route: { project: "SASE", via: "tag", note: "SASE.md" },
          visibility: "public",
          modes: {
            direct: { allowed: false, tag: "#agent", size: "small", visibility: "public", refusal: { code: "blocked", message: "Too big for direct" } },
            plan: { allowed: true, tag: "#agent_plan", size: "large", visibility: "public", refusal: null },
            research: { allowed: true, tag: "#agent_research", size: "medium", visibility: "public", refusal: null },
          },
        }),
      ),
    ),
  );
  await new Promise((r) => setTimeout(r, 0));
  flushDeferred();

  const bannerReady = findByClass(picker.contentEl, "bob-task-card-delegate-banner")[0];
  assert.match(collectText(bannerReady), /→ SASE 🌐 · Public bead store/);
  // Disabled mode (1) refuses and writes zero bytes.
  pressKey(picker, "1");
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(editorStub.getWrites().length, 0);
  assert.match(notices[notices.length - 1], /Too big for direct/);

  // Shortcut 2 applies #agent and a Plan recipe in one atomic write and closes cleanly.
  pressKey(picker, "2");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(editorStub.getWrites().length, 1);
  assert.equal(editorStub.getText(), "- [ ] #task Fix parser [fresh:: 2026-12-17] #agent ^fix\n\t```sase\n\t#plan\n\t```");
  assert.equal(picker.pickerOpen, false);

  // Cancellation via Esc / q / Ctrl+[ / Backspace / late reply never writes.
  let lateResolve = null;
  const second = openPickerHarness({
    lineText: "- [ ] #task Second task",
    previewRunner: () => new Promise((resolve) => {
      lateResolve = resolve;
    }),
  });
  pressKey(second.picker, "d");
  flushDeferred();
  await Promise.resolve();
  assert.equal(second.picker.stage, "value");
  // Empty Backspace backs out to Task Card with zero writes.
  second.picker.inputEl.focus();
  pressKey(second.picker, "Backspace");
  await Promise.resolve();
  assert.equal(second.picker.stage, "task-card");
  assert.equal(second.picker.taskCardDelegateStageState, null);
  lateResolve(helpers.buildTaskCardDelegateErrorState(null, "late", "late error"));
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(second.picker.stage, "task-card", "late reply is discarded after back-out");
  assert.equal(second.editorStub.getWrites().length, 0);

  // Reopen Delegate and cancel via Escape / q / Ctrl+[ / Back button.
  for (const closeAction of [
    (m) => pressKey(m, "Escape"),
    (m) => { m.inputEl.focus(); pressKey(m, "q"); },
    (m) => { m.inputEl.focus(); pressKey(m, "[", { ctrlKey: true }); },
    (m) => click(m.taskCardBackButtonEl),
  ]) {
    pressKey(second.picker, "d");
    flushDeferred();
    await Promise.resolve();
    assert.equal(second.picker.stage, "value");
    closeAction(second.picker);
    flushDeferred();
    await Promise.resolve();
    assert.equal(second.picker.stage, "task-card");
    assert.equal(second.picker.taskCardDelegateStageState, null);
    assert.equal(second.editorStub.getWrites().length, 0);
  }

  // Key 3 still writes the recipe when #agent is already present.
  const replaceHarness = openPickerHarness({
    lineText: "- [ ] #task Fix parser #agent [fresh:: 2026-12-17] ^fix",
    previewRunner: (target) =>
      Promise.resolve(
        helpers.buildTaskCardDelegateReadyState(
          target,
          parseTaskCardDelegatePreviewResponse(makePreviewJson(), null, "#agent"),
        ),
      ),
  });
  pressKey(replaceHarness.picker, "d");
  await new Promise((r) => setTimeout(r, 10));
  flushDeferred();
  pressKey(replaceHarness.picker, "3");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(replaceHarness.editorStub.getWrites().length, 1);
  assert.equal(replaceHarness.editorStub.getText(), "- [ ] #task Fix parser #agent [fresh:: 2026-12-17] ^fix\n\t```sase\n\t#research_swarm\n\t```");
  assert.equal(replaceHarness.picker.pickerOpen, false);

  // Unknown visibility preview fails closed even when preview said allowed:true.
  const unknownHarness = openPickerHarness({
    lineText: "- [ ] #task Unknown store ^unk",
    previewRunner: (target) =>
      Promise.resolve(
        helpers.buildTaskCardDelegateReadyState(
          target,
          parseTaskCardDelegatePreviewResponse(
            makePreviewJson({
              visibility: "unknown",
              modes: {
                direct: { allowed: true, tag: "#agent", size: "small", visibility: "unknown", refusal: null },
                plan: { allowed: true, tag: "#agent_plan", size: "large", visibility: "unknown", refusal: null },
                research: { allowed: true, tag: "#agent_research", size: "medium", visibility: "unknown", refusal: null },
              },
            }),
          ),
        ),
      ),
  });
  pressKey(unknownHarness.picker, "d");
  await new Promise((r) => setTimeout(r, 10));
  flushDeferred();
  const unknownBanner = findByClass(unknownHarness.picker.contentEl, "bob-task-card-delegate-banner")[0];
  assert.match(collectText(unknownBanner), /Visibility unknown/);
  pressKey(unknownHarness.picker, "1");
  pressKey(unknownHarness.picker, "Enter");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(unknownHarness.editorStub.getWrites().length, 0);
  assert.equal(unknownHarness.picker.stage, "value");

  // Re-delegating an already armed Plan task with no change writes zero bytes.
  const sameHarness = openPickerHarness({
    lineText: "- [ ] #task Fix parser #agent ^fix",
    content: "- [ ] #task Fix parser #agent ^fix\n\t~~~sase\n\t#plan\n\t~~~",
    previewRunner: (target) =>
      Promise.resolve(
        helpers.buildTaskCardDelegateReadyState(
          target,
          parseTaskCardDelegatePreviewResponse(makePreviewJson({ sase_block: { present: true, mode: "plan" } }), null, "#agent"),
        ),
      ),
  });
  pressKey(sameHarness.picker, "d");
  await new Promise((r) => setTimeout(r, 10));
  flushDeferred();
  pressKey(sameHarness.picker, "2");
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sameHarness.editorStub.getWrites().length, 0);
  assert.equal(sameHarness.picker.pickerOpen, false);
});

test("docs/task-card.md describes Delegate switch, modes, preview, and fail-closed safety", () => {
  const doc = fs.readFileSync(path.join(DOCS, "task-card.md"), "utf8").replace(/\s+/g, " ");
  for (const phrase of [
    "Delegate",
    "agent_card.delegate: true",
    "sase bob preview",
    "Checking destination…",
    "Private stores",
    "Public bead store",
    "#agent",
    "#agent_plan",
    "#agent_research",
    "#research_swarm",
    "Edit sase block",
  ]) {
    assert.ok(doc.includes(phrase), `docs/task-card.md mentions ${phrase}`);
  }
});

const TASK = "- [ ] #task Check parsing ^parser";
const ARMED = TASK.replace(" ^", " #agent ^");
const block = (text) => "\n\t```sase\n\t" + text.replaceAll("\n", "\n\t") + "\n\t```";
const tick = () => new Promise((resolve) => setImmediate(resolve));

function preview(mode) {
  return (target) => helpers.buildTaskCardDelegateReadyState(target,
    parseTaskCardDelegatePreviewResponse(makePreviewJson({
      sase_block: { present: Boolean(mode), mode: mode || "direct" },
    }), null, target.currentTag));
}

test("preset text edits recognize only whole mode markers and preserve authored text", () => {
  const merge = helpers.taskCardDelegateMergeRecipe;
  for (const name of ["#plan", "#if_so_plan", "#epic", "#tale"]) {
    const input = "+tools  %dispatch:remote\r\n" + name + "\t%m:@xlarge  ";
    assert.deepEqual(merge(input, "#research_swarm"), {
      ok: true, before: input, after: input.replace(name, "#research_swarm"), confirm: false,
    });
    assert.equal(merge(name, "#plan").after, "#plan");
  }
  for (const [before, macro, after, confirm] of [
    ["", "#plan", "#plan", false],
    ["+dev", "#plan", "+dev #plan", false],
    ["+dev  %m:opus\nKeep prose", "#research_swarm", "+dev  #research_swarm %m:opus\nKeep prose", false],
    ["#research_swarm", "#plan", "#plan", false],
    ["#research_swarm(linker=true)", "#plan", "#plan", true],
    ["#plan:: discuss it", "#research_swarm", "#research_swarm:: discuss it", true],
    ["#epic(size=large) %m:test", "#research_swarm", "#research_swarm %m:test", true],
    ["+dev #tale\n  Focus {{ bead_id }}  ", "#research_swarm", "+dev #research_swarm\n  Focus {{ bead_id }}  ", true],
    ["%e:local #research_swarm(gemini=true, plan=true):: hot path", "#plan", "%e:local #plan:: hot path", true],
    ["#research_swarm(x=true):: keep", "#research_swarm", "#research_swarm(x=true):: keep", false],
    ["#plan(foo=1)", "#plan", "#plan(foo=1)", false],
    ["#tale:: explain", "", "#tale:: explain", false],
    ["#planning #epic2 `#tale` foo#plan", "#plan", "#plan #planning #epic2 `#tale` foo#plan", false],
  ]) {
    assert.deepEqual(merge(before, macro), { ok: true, before, after, confirm }, before);
  }
  for (const ambiguous of ["#epic #plan", "#research_swarm(missing", "#research_swarm(foo=(bar))"]) {
    assert.equal(merge(ambiguous, "#plan").ok, false);
  }
  assert.equal(merge("#custom", "#plan", "research").ok, false);
});

test("Do respects the active recipe's preview refusal and only one row is current", () => {
  const report = JSON.parse(makePreviewJson({ sase_block: { present: true, mode: "research" } }));
  report.modes.research = { allowed: false, visibility: "public", refusal: { code: "blocked", message: "No research" } };
  const parsed = parseTaskCardDelegatePreviewResponse(report, null, "#agent");
  assert.equal(parsed.recipeMode, "research");
  assert.deepEqual(parsed.rows.filter((r) => r.isCurrentTag).map((r) => r.mode), ["research"]);
  assert.equal(parsed.rows[0].allowed, false);
  assert.equal(parsed.rows[0].refusalMessage, "No research");
  assert.equal(parsed.rows[1].allowed, true);
  assert.ok(parsed.rows.every((r) => r.tag === "#agent"));
});

test("Edit handles spaces, CRLF, empty interiors, nested decoys and invalid ownership", () => {
  const edit = (text) => helpers.taskCardDelegateEditRecipe(text,
    helpers.taskCardDelegateRecipe(text, { line: 1, rawLine: TASK }));
  const prefix = "🐈\r\n" + TASK + "\r\n";
  const link = "  - 🪢 **LINKS:** [[#^b]]\r\n";
  const req = "  - [ ] req\r\n    ```sase\r\n    nested\r\n    ```\r\n";
  const result = edit(prefix + link + req);
  assert.equal(result.updated, prefix + link + "  ```sase\r\n  \r\n  ```\r\n" + req);
  assert.deepEqual(result.cursor, { line: 4, ch: 2 });
  const adjacent = prefix + "  - ~~~sase\r\n    ~~~\r\n";
  assert.deepEqual(edit(adjacent), {
    ok: true, updated: prefix + "  - ~~~sase\r\n    \r\n    ~~~\r\n", cursor: { line: 3, ch: 4 },
  });
  for (const malformed of ["  ~~~sase\r\n", " ~~~sase\r\n ~~~", "  ~~~sase\r\n  ~~~" + block("other")]) {
    assert.equal(edit(prefix + malformed).code, "sase_invalid");
  }
});

test("e inserts a skeleton while waiting and focuses an existing payload offline without writing", async () => {
  const first = openPickerHarness({ lineText: TASK, previewRunner: () => new Promise(() => {}) });
  pressKey(first.picker, "d");
  pressKey(first.picker, "e");
  await tick();
  assert.equal(first.picker.pickerOpen, false);
  assert.deepEqual(first.editorStub.getWrites(), [TASK + block("")]);
  assert.deepEqual(first.editorStub.editor.getCursor(), { line: 2, ch: 1 });

  const second = openPickerHarness({
    lineText: TASK, content: TASK + "\n\t- ~~~sase\n\t  +project\n\t  ~~~",
    previewRunner: (target) => helpers.buildTaskCardDelegateErrorState(target, "offline", "offline"),
  });
  pressKey(second.picker, "d");
  await tick();
  click(findByClass(second.picker.contentEl, "bob-task-card-delegate-edit")[0]);
  await tick();
  assert.equal(second.picker.pickerOpen, false);
  assert.deepEqual(second.editorStub.getWrites(), []);
  assert.deepEqual(second.editorStub.editor.getCursor(), { line: 2, ch: 3 });
});

test("review shows the full merge, supports escape and requires explicit confirmation", async () => {
  const before = "+dev %m:fast #research_swarm(image=true):: compare\n\n\t{{ bead_id }}\nlast";
  const after = before.replace("#research_swarm(image=true)", "#plan");
  const suffix = "\n\t- [ ] keep this\n- [ ] #task sibling" + block("unrelated");
  const { picker, editorStub } = openPickerHarness({
    lineText: TASK, content: TASK + block(before) + suffix, previewRunner: preview("research"),
  });
  pressKey(picker, "d");
  await tick();
  assert.match(collectText(picker.contentEl), /Current recipe · research/);
  const bodies = () => findByClass(picker.contentEl, "bob-task-card-delegate-recipe").map((el) => el.textContent);
  assert.deepEqual(bodies(), [before.split("\n").slice(0, 3).join("\n") + " …"]);
  pressKey(picker, "2");
  await tick();
  assert.deepEqual(bodies(), [before, after]);
  pressKey(picker, "2");
  pressKey(picker, "Enter", { repeat: true });
  pressKey(picker, "Escape");
  assert.equal(picker.taskCardDelegatePending, null);
  assert.equal(editorStub.getWrites().length, 0);
  pressKey(picker, "2");
  await tick();
  assert.equal(editorStub.getWrites().length, 0);
  pressKey(picker, "Enter");
  await tick();
  assert.deepEqual(editorStub.getWrites(), [ARMED + block(after) + suffix]);
  assert.equal(picker.pickerOpen, false);
});

test("preset swaps keep the fence's machine and canonicalize its opener", async () => {
  const machineBlock = (machine, text) => "\n\t```sase @" + machine + "\n\t" + text.replaceAll("\n", "\n\t") + "\n\t```";
  const before = "#research_swarm(image=true):: compare";
  const { picker, editorStub } = openPickerHarness({
    lineText: TASK, content: TASK + machineBlock("Apollo", before), previewRunner: preview("research"),
  });
  pressKey(picker, "d");
  await tick();
  pressKey(picker, "2");
  await tick();
  pressKey(picker, "Enter");
  await tick();
  assert.deepEqual(editorStub.getWrites(),
    [ARMED + machineBlock("apollo", before.replace("#research_swarm(image=true)", "#plan"))]);
  assert.equal(picker.pickerOpen, false);
});

test("the Delegate banner names the fence machine and ghosts the default on armed tasks", async () => {
  const parsed = { agents: { writer: "athena", machines: [
    { name: "athena", label: "home server", color: "blue" },
    { name: "apollo", label: "rendezvous server", color: "orange", key: "p" },
  ] } };
  const machineBlock = (machine, text) => "\n\t```sase @" + machine + "\n\t" + text + "\n\t```";
  const named = openPickerHarness({
    lineText: TASK, content: TASK + machineBlock("apollo", "#research_swarm"), previewRunner: preview("research"),
  });
  named.plugin.saseMachineOptions = { parsed };
  pressKey(named.picker, "d");
  await tick();
  assert.match(collectText(named.picker.contentEl), /● apollo/);

  const ghost = openPickerHarness({
    lineText: ARMED, content: ARMED + block("#plan"), previewRunner: preview("plan"),
  });
  ghost.plugin.saseMachineOptions = { parsed };
  pressKey(ghost.picker, "d");
  await tick();
  assert.match(collectText(ghost.picker.contentEl), /● athena/);

  const idle = openPickerHarness({
    lineText: TASK, content: TASK + block("#plan"), previewRunner: preview("plan"),
  });
  idle.plugin.saseMachineOptions = { parsed };
  pressKey(idle.picker, "d");
  await tick();
  assert.doesNotMatch(collectText(idle.picker.contentEl), /● (apollo|athena)/);
});

test("a change during review or inbox routing cancels both edits", async () => {
  for (const when of ["review", "routing"]) {
    const original = TASK + block("#plan\nkeep this");
    const { picker, editorStub } = openPickerHarness({
      lineText: TASK, content: original, previewRunner: preview("plan"),
    });
    const drift = () => editorStub.editor.replaceRange("more ", { line: 3, ch: 1 }, { line: 3, ch: 1 });
    pressKey(picker, "d");
    await tick();
    pressKey(picker, "3");
    await tick();
    if (when === "review") drift();
    else picker.runInboxRoutedCommit = (_action, write) => { drift(); return write(); };
    pressKey(picker, "Enter");
    await tick();
    assert.match(notices.at(-1), /Note changed/);
    assert.deepEqual(editorStub.getWrites(), [original.replace("keep", "more keep")]);
  }
});

test("Do and Tags g on/off keep a noncanonical recipe byte-for-byte", async () => {
  const recipe = "\n\t- ~~~sase\n\t  #research_swarm(plan=true):: notes  \n\t  ~~~\n";
  const first = openPickerHarness({
    lineText: TASK, content: TASK + recipe, previewRunner: preview("research"),
  });
  pressKey(first.picker, "d");
  await tick();
  pressKey(first.picker, "1");
  await tick();
  assert.deepEqual(first.editorStub.getWrites(), [ARMED + recipe]);
  for (const [from, to] of [[ARMED, TASK], [TASK, ARMED]]) {
    const { picker, editorStub } = openPickerHarness({ lineText: from, content: from + recipe });
    pressKey(picker, "g");
    pressKey(picker, "g");
    pressKey(picker, "Enter");
    await tick();
    assert.deepEqual(editorStub.getWrites(), [to + recipe]);
  }
});
