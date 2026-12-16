// Task Card Tags commit: generation lock, one transaction per note,
// preimage refusal, Vault.process CRLF, inbox cancel, and the `tags`
// walk outcome (`hideAdded` advances; other tag edits stay).
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  notices,
  helpers,
  TransactionEditor,
} = require("./navigation-hotkeys-harness.cjs");

function clearNotices() {
  notices.length = 0;
}

const report = {
  schema_version: 1,
  tags: [
    { name: "agent", tag: "#agent", group: "agent", accelerator: "a", listed: true, reserved: true },
    { name: "agent_plan", tag: "#agent_plan", group: "agent", accelerator: "p", listed: true, reserved: true },
    { name: "agent_research", tag: "#agent_research", group: "agent", accelerator: "r", listed: true, reserved: true },
    { name: "off", tag: "#off", group: "clock", accelerator: "of", listed: true, reserved: true },
    { name: "on", tag: "#on", group: "clock", accelerator: "on", listed: true, reserved: true },
    { name: "hide", tag: "#hide", group: null, accelerator: "h", listed: true, reserved: false },
  ],
};

function target(rawLine, options = {}) {
  return {
    path: options.path || "Tasks/Alpha.md",
    line: options.line || 0,
    rawLine,
    noteText: options.noteText || `${rawLine}\n`,
    closed: options.closed === true,
    landed: options.landed === true,
  };
}

function stageModel(rawLine, options = {}) {
  return helpers.buildTaskCardTagsStageModel({
    report,
    targets: [target(rawLine, options)],
    review: options.review,
  });
}

function hidePlan(rawLine, options = {}) {
  const model = helpers.taskCardTagsToggleRow(stageModel(rawLine, options), "hide");
  return { model, plan: model.editPlan };
}

function tagPlan(rawLine, name, options = {}) {
  const model = helpers.taskCardTagsToggleRow(stageModel(rawLine, options), name);
  return { model, plan: model.editPlan };
}

function tagsPicker(overrides = {}) {
  const proto = helpers.BulletPropertyPickerModal.prototype;
  assert.equal(typeof proto.applyTaskCardTagsDraft, "function");
  const line = overrides.line || "- [ ] #task Ship it ^ship";
  const extra = overrides.extraLines || [];
  const ending = overrides.ending || "\n";
  const content = [line, ...extra].join(ending) + (overrides.trailing === false ? "" : ending);
  const editor = overrides.editor || new TransactionEditor(content, { line: 0, ch: 0 });
  const filePath = overrides.filePath || "Tasks/Alpha.md";
  const files = overrides.files || new Map([[filePath, editor.getValue()]]);
  const processCalls = [];
  const continueCalls = [];
  const picker = Object.create(proto);
  picker.filePath = filePath;
  picker.editor = editor;
  picker.cursor = { line: 0, ch: 0 };
  picker.lineText = line;
  picker.reviewLineIndex = 0;
  picker.reviewBeforeLine = line;
  picker.reviewOriginContent = content;
  picker.taskSession = overrides.taskSession || null;
  picker.linkSession = overrides.linkSession || null;
  picker.inboxRoute = Object.hasOwn(overrides, "inboxRoute") ? overrides.inboxRoute : null;
  picker.reviewOrigin = overrides.reviewOrigin || null;
  picker.reviewSettleDeferred = false;
  picker.inboxRouteCommitInFlight = false;
  picker.inboxRouteResult = null;
  picker.modalEl = { addClass() {}, removeClass() {} };
  picker.stage = overrides.stage || "task-card";
  picker.taskCardListEl = { focus() {} };
  picker.inputEl = { focus() {} };
  picker.pickerOpen = true;
  picker.closed = false;
  picker.taskCardTagsReport = report;
  picker.taskCardTagsStageModel = overrides.model || null;
  picker.isLinkSession = function () {
    return Boolean(this.linkSession && this.linkSession.kind === "task-link");
  };
  picker.isCountedSession = function () {
    return Boolean(this.taskSession && this.taskSession.explicit === true);
  };
  picker.getEditorContent = function () {
    return String(this.editor.getValue() || "");
  };
  picker.close = function () {
    this.pickerOpen = false;
    this.closed = true;
  };
  picker.revealQuickRollCard = function () {};
  picker.app = {
    vault: {
      getAbstractFileByPath: (path) => (files.has(path) ? { path } : null),
      process: async (file, transform) => {
        processCalls.push(file.path);
        const next = transform(files.get(file.path));
        files.set(file.path, next);
        if (picker.editor && file.path === picker.filePath) {
          picker.editor.content = next;
        }
      },
    },
    workspace: overrides.workspace || null,
  };
  picker.plugin = {
    app: picker.app,
    getOpenMarkdownEditorForPath: (path) => {
      if (path === picker.filePath) return picker.editor;
      return overrides.openEditors && overrides.openEditors.get(path) || null;
    },
    promptInboxRoute: overrides.promptInboxRoute || (async () => ({ kind: "cancel" })),
    commitInboxRoute: overrides.commitInboxRoute || (async () => {
      throw new Error("commitInboxRoute should not run");
    }),
    continueReviewWalkAfter: async (origin, outcome) => {
      continueCalls.push({ origin, outcome });
      return { ok: true, advanced: outcome && outcome.hideAdded === true };
    },
  };
  return { picker, editor, files, processCalls, continueCalls };
}

test("Ctrl+D on the Tags row emits clear-tags", () => {
  const model = {
    kind: "task-card",
    selectedRowId: "tags",
    session: { targetCount: 1 },
    rows: [{
      id: "tags",
      kind: "property",
      enabled: true,
      deletable: true,
      targetCount: 1,
    }],
  };
  const intent = helpers.resolveTaskCardKey(model, { key: "d", ctrlKey: true });
  assert.equal(intent.type, "clear-tags");
  assert.equal(intent.rowId, "tags");
});

test("one editor transaction and one undo apply a hide tag", async () => {
  clearNotices();
  const line = "- [ ] #task Ship it ^ship";
  const { model, plan } = hidePlan(line, { landed: true });
  const { picker, editor } = tagsPicker({ line, model });
  const ok = await picker.applyTaskCardTagsDraft(plan, { model });
  assert.equal(ok, true);
  assert.equal(editor.transactions.length, 1);
  assert.equal(editor.undoGroups, 1);
  assert.match(editor.getValue(), /#hide/);
  assert.doesNotMatch(editor.getValue(), /\[fresh::/);
  assert.equal(notices.at(-1), "🏷 #hide added");
  assert.equal(editor.undo(), true);
  assert.equal(editor.getValue().split(/\r?\n/)[0], line);
  assert.equal(picker.closed, true);
});

test("open-editor hide commit on a Next line keeps the star mark", async () => {
  clearNotices();
  const line = "- [*] #task Ship it ^ship";
  const written = "- [*] #task Ship it #hide ^ship";
  const { model, plan } = hidePlan(line, { landed: true });
  const { picker, editor } = tagsPicker({ line, model });
  const ok = await picker.applyTaskCardTagsDraft(plan, { model });
  assert.equal(ok, true);
  assert.equal(editor.transactions.length, 1);
  assert.equal(editor.undoGroups, 1);
  assert.equal(editor.getValue().split(/\r?\n/)[0], written);
  assert.match(editor.getValue().split(/\r?\n/)[0], /\[\*\]/);
  assert.equal(notices.at(-1), "🏷 #hide added");
  assert.equal(picker.closed, true);
});

test("stale preimage refuses that note and writes nothing", async () => {
  clearNotices();
  const line = "- [ ] #task Ship it ^ship";
  const { model, plan } = hidePlan(line, { landed: true });
  const { picker, editor } = tagsPicker({ line, model });
  editor.content = "- [ ] #task Ship it (edited) ^ship\n";
  const ok = await picker.applyTaskCardTagsDraft(plan, { model });
  assert.equal(ok, false);
  assert.equal(editor.transactions.length, 0);
  assert.match(editor.getValue(), /edited/);
  assert.doesNotMatch(editor.getValue(), /#hide/);
  assert.equal(notices.at(-1), "Task changed; reopen the card");
  assert.equal(picker.closed, false);
});

test("identical twin lines stay pinned to the recorded index", async () => {
  clearNotices();
  const line = "- [ ] #task Twin ^twin";
  const { model, plan } = hidePlan(line, { line: 0, landed: true });
  const { picker, editor } = tagsPicker({
    line,
    extraLines: [line],
    model,
  });
  const ok = await picker.applyTaskCardTagsDraft(plan, { model });
  assert.equal(ok, true);
  const lines = editor.getValue().split(/\r?\n/);
  assert.match(lines[0], /#hide/);
  assert.equal(lines[1], line);
});

test("Vault.process keeps CRLF and splices only the target line", async () => {
  clearNotices();
  const line = "- [ ] #task Closed note ^closed";
  const { model, plan } = hidePlan(line, { path: "Tasks/Closed.md", landed: true });
  const crlf = `${line}\r\n- [ ] #task Other ^other\r\n`;
  const files = new Map([["Tasks/Closed.md", crlf]]);
  const { picker, processCalls } = tagsPicker({
    line,
    filePath: "Tasks/Alpha.md",
    files,
    model,
    editor: new TransactionEditor("- [ ] #task Other card ^card\n", { line: 0, ch: 0 }),
  });
  picker.plugin.getOpenMarkdownEditorForPath = () => null;
  picker.filePath = "Tasks/Alpha.md";
  const ok = await picker.applyTaskCardTagsDraft(plan, { model });
  assert.equal(ok, true);
  assert.deepEqual(processCalls, ["Tasks/Closed.md"]);
  const written = files.get("Tasks/Closed.md");
  assert.equal(written.includes("\r\n"), true);
  assert.match(written.split(/\r?\n/)[0], /#hide/);
  assert.equal(written.split(/\r?\n/)[1], "- [ ] #task Other ^other");
  assert.doesNotMatch(written, /\[fresh::/);
});

test("route-gate cancel restores the draft and writes nothing", async () => {
  clearNotices();
  const line = "- [ ] #task Triage me";
  const { model, plan } = hidePlan(line, { path: "mac_inbox.md", landed: true });
  const { picker, editor } = tagsPicker({
    line,
    extraLines: ["- [ ] #task Next"],
    filePath: "mac_inbox.md",
    inboxRoute: { sourcePath: "mac_inbox.md", inboxName: "mac_inbox" },
    model,
    promptInboxRoute: async () => ({ kind: "cancel" }),
  });
  const before = editor.getValue();
  const ok = await picker.applyTaskCardTagsDraft(plan, { model });
  assert.equal(ok, false);
  assert.equal(editor.getValue(), before);
  assert.equal(editor.transactions.length, 0);
  assert.equal(picker.closed, false);
  assert.equal(picker.pickerOpen, true);
});

test("held duplicate dispatch never writes twice", async () => {
  clearNotices();
  const line = "- [ ] #task Ship it ^ship";
  const { model, plan } = hidePlan(line, { landed: true });
  const { picker, editor } = tagsPicker({ line, model });
  picker.taskCardTagsCommitInFlight = true;
  const blocked = await picker.applyTaskCardTagsDraft(plan, { model });
  assert.equal(blocked, false);
  assert.equal(editor.transactions.length, 0);
  picker.taskCardTagsCommitInFlight = false;
  let resume;
  const gate = new Promise((resolve) => {
    resume = resolve;
  });
  const original = picker.writeTaskCardTagsEditorNote.bind(picker);
  picker.writeTaskCardTagsEditorNote = function (...args) {
    return gate.then(() => original(...args));
  };
  const first = picker.applyTaskCardTagsDraft(plan, { model });
  const second = picker.applyTaskCardTagsDraft(plan, { model });
  resume();
  assert.equal(await first, true);
  assert.equal(await second, false);
  assert.equal(editor.transactions.length, 1);
  assert.equal((editor.getValue().match(/#hide/g) || []).length, 1);
});

test("a late reply after Back is dropped", async () => {
  clearNotices();
  const line = "- [ ] #task Closed note ^closed";
  const { model, plan } = hidePlan(line, { path: "Tasks/Closed.md", landed: true });
  const files = new Map([["Tasks/Closed.md", `${line}\n`]]);
  let resume;
  const gate = new Promise((resolve) => {
    resume = resolve;
  });
  const { picker, processCalls, continueCalls } = tagsPicker({
    line,
    filePath: "Tasks/Alpha.md",
    files,
    model,
    editor: new TransactionEditor("- [ ] #task Other card ^card\n", { line: 0, ch: 0 }),
  });
  picker.plugin.getOpenMarkdownEditorForPath = () => null;
  picker.app.vault.process = async (file, transform) => {
    await gate;
    processCalls.push(file.path);
    files.set(file.path, transform(files.get(file.path)));
  };
  const pending = picker.applyTaskCardTagsDraft(plan, { model });
  picker.pickerOpen = false;
  resume();
  assert.equal(await pending, false);
  assert.equal(files.get("Tasks/Closed.md"), `${line}\n`);
  assert.equal(continueCalls.length, 0);
  assert.equal(picker.closed, false);
});

test("]s + #hide advances once; agent, unhide, clock, and no-ops stay", async () => {
  const { reviewOutcomeResolves: resolves } = helpers;
  const today = "2026-12-16";
  const walkTiers = ["new", "projects", "pending", "next", "recurring", "tickler", "rotten"];
  for (const tier of walkTiers) {
    assert.equal(
      resolves(tier, { kind: "tags", hideAdded: true }, today),
      true,
      `${tier} +#hide advances`,
    );
    assert.equal(
      resolves(tier, { kind: "tags", hideAdded: false }, today),
      false,
      `${tier} without hide stays`,
    );
  }
  for (const tier of ["pre", "post"]) {
    assert.equal(
      resolves(tier, { kind: "tags", hideAdded: true }, today),
      false,
      `${tier} stays even with #hide`,
    );
  }

  clearNotices();
  const line = "- [ ] #task Next work ^next";
  const hide = hidePlan(line, { landed: true, review: { hasLanding: true, tier: "NEXT" } });
  const { picker, continueCalls } = tagsPicker({
    line,
    model: hide.model,
    reviewOrigin: { key: "next", tier: "next", path: "Tasks/Alpha.md", queueBefore: [] },
  });
  assert.equal(await picker.applyTaskCardTagsDraft(hide.plan, { model: hide.model }), true);
  assert.equal(continueCalls.length, 1);
  assert.equal(continueCalls[0].outcome.kind, "tags");
  assert.equal(continueCalls[0].outcome.hideAdded, true);

  const agent = tagPlan(line, "agent", { landed: true });
  const agentPicker = tagsPicker({
    line,
    model: agent.model,
    reviewOrigin: { key: "next", tier: "next", path: "Tasks/Alpha.md", queueBefore: [] },
  });
  assert.equal(await agentPicker.picker.applyTaskCardTagsDraft(agent.plan, { model: agent.model }), true);
  assert.equal(agentPicker.continueCalls[0].outcome.kind, "tags");
  assert.equal(agentPicker.continueCalls[0].outcome.hideAdded, false);
  assert.doesNotMatch(agentPicker.editor.getValue(), /\[fresh::/);

  const presentHide = "- [ ] #task Hidden #hide ^hid";
  const unhide = tagPlan(presentHide, "hide", { landed: true });
  const unhidePicker = tagsPicker({
    line: presentHide,
    model: unhide.model,
    reviewOrigin: { key: "next", tier: "next", path: "Tasks/Alpha.md", queueBefore: [] },
  });
  assert.equal(await unhidePicker.picker.applyTaskCardTagsDraft(unhide.plan, { model: unhide.model }), true);
  assert.equal(unhidePicker.continueCalls[0].outcome.hideAdded, false);
  assert.doesNotMatch(unhidePicker.editor.getValue(), /#hide/);

  const clock = tagPlan(line, "off", { landed: true });
  const clockPicker = tagsPicker({
    line,
    model: clock.model,
    reviewOrigin: { key: "next", tier: "next", path: "Tasks/Alpha.md", queueBefore: [] },
  });
  assert.equal(await clockPicker.picker.applyTaskCardTagsDraft(clock.plan, { model: clock.model }), true);
  assert.equal(clockPicker.continueCalls[0].outcome.hideAdded, false);
  assert.match(clockPicker.editor.getValue(), /#off/);

  const noop = stageModel(line, { landed: true });
  const noopPicker = tagsPicker({
    line,
    model: noop,
    reviewOrigin: { key: "next", tier: "next", path: "Tasks/Alpha.md", queueBefore: [] },
  });
  assert.equal(await noopPicker.picker.applyTaskCardTagsDraft(noop.editPlan, { model: noop }), true);
  assert.equal(noopPicker.continueCalls[0].outcome.hideAdded, false);
  assert.equal(noopPicker.editor.transactions.length, 0);
});

test("Ctrl+D clear-all reuses the commit path and never stamps freshness", async () => {
  clearNotices();
  const line = "- [ ] #task Clean #agent #hide ^clean";
  const model = helpers.taskCardTagsClearAllPresent(stageModel(line, { landed: true }));
  const { picker, editor } = tagsPicker({ line, model });
  const ok = await picker.applyTaskCardTagsClearAll();
  assert.equal(ok, true);
  assert.equal(editor.transactions.length, 1);
  assert.doesNotMatch(editor.getValue(), /#agent|#hide/);
  assert.doesNotMatch(editor.getValue(), /\[fresh::/);
  assert.match(notices.at(-1), /🏷 /);
  assert.match(notices.at(-1), /#agent removed/);
  assert.match(notices.at(-1), /#hide removed/);
});

test("counted session writes every eligible target in one transaction", async () => {
  clearNotices();
  const first = "- [ ] #task First ^first";
  const second = "- [ ] #task Second ^second";
  const model = helpers.taskCardTagsToggleRow(
    helpers.buildTaskCardTagsStageModel({
      report,
      targets: [
        target(first, { line: 0, landed: true }),
        target(second, { line: 1 }),
      ],
    }),
    "hide",
  );
  const { picker, editor } = tagsPicker({
    line: first,
    extraLines: [second],
    model,
    taskSession: {
      explicit: true,
      targets: [
        { line: 0, rawLine: first },
        { line: 1, rawLine: second },
      ],
    },
  });
  const ok = await picker.applyTaskCardTagsDraft(model.editPlan, { model });
  assert.equal(ok, true);
  assert.equal(editor.transactions.length, 1);
  const lines = editor.getValue().split(/\r?\n/);
  assert.match(lines[0], /#hide/);
  assert.match(lines[1], /#hide/);
});
