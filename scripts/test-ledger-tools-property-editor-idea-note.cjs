// The `Idea note` row of the `=` settings editor: it previews `bob ideas
// enable` or `disable`, and Enter runs it (bob-cli docs/idea-notes.md).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { helpers: h } = require("./ledger-tools-harness.cjs");

const shown = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "idea_notes", "props-show.json"), "utf8"));
const ROW = "setting::idea_note";

// A report of the project with the row Bob gives it.
function noteReport(on, overrides = {}) {
  const report = structuredClone(shown.project);
  if (!on) report.properties = report.properties.filter((row) => row.key !== "idea_note");
  const value = on ? report.properties.find((row) => row.key === "idea_note").value : null;
  report.fingerprint = `sha256:${on ? "on" : "off"}`;
  report.contract.settings.push({
    id: "idea_note", label: "Idea note", keys: ["idea_note"], stage: "command", declared: on, value,
    effective: on
      ? { value: "sase_ideas", source: "self", from: "sase_ideas.md", label: "sase_ideas" }
      : { value: null, source: "none", label: "Off" },
    help: "A second note that holds this note's parked tasks.", disabled: false,
    action: on ? "ideas_disable" : "ideas_enable", ...overrides,
  });
  return report;
}

function run(verb, overrides = {}) {
  const on = verb === "enable";
  return {
    schema_version: 1, ok: true, command: verb, dry_run: true, pairs: [], warnings: [], cannot_apply: null,
    counts: { moves: 78, files: 5 },
    switch: { owner: "sase.md", idea_note: "sase_ideas.md", on, key: on ? "added" : "removed", note: on ? "created" : "deleted" },
    ...overrides,
  };
}

// An open editor whose bob answers from `answers`, one per call.
function editor(report, answers, after = report) {
  const calls = [];
  const plugin = {
    taskSettleFlushPending: () => calls.push("flush"),
    projectLifecycleSaveOpenMarkdownViews: async () => { calls.push("save"); return { ok: true }; },
    apiPropertyShow: async () => { calls.push("show"); return { ok: true, report: after }; },
    ideaNoteExecFile: (_bob, args, _options, done) => {
      calls.push(args.join(" "));
      const answer = answers.shift();
      setImmediate(() => answer.killed
        ? done(Object.assign(new Error("killed"), { killed: true }), "", "")
        : done(answer.ok === false ? Object.assign(new Error("exit"), { code: 1 }) : null,
          typeof answer === "string" ? answer : JSON.stringify(answer), ""));
    },
  };
  const modal = new h.PropertyEditorModal({}, { filePath: report.path, report, plugin });
  modal.propertyPlugin = plugin;
  modal.paintPropertyEditor = () => {};
  modal.selectedId = ROW;
  return { modal, calls, entry: () => h.propertyEditorSettingsFindEntry(modal, ROW) };
}

const key = (name, overrides = {}) => ({ key: name, preventDefault() {}, stopPropagation() {}, ...overrides });
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

test("the row shows the idea note's name or Off, and why it is locked", () => {
  const text = (report) => editor(report, []).entry().row.value;
  assert.equal(text(noteReport(true)), "idea_note · sase_ideas");
  assert.equal(text(noteReport(false)), "idea_note · Off");
  assert.equal(text(noteReport(true, { disabled: true, reason: "mac moves tasks, not this machine" })),
    "idea_note · sase_ideas · mac moves tasks, not this machine");
  const issue = { code: "idea_note_note_missing", severity: "warning", message: "idea_note: names no note" };
  assert.equal(text(noteReport(false, { issues: [issue] })), "idea_note · Off · idea_note: names no note");
});

test("choosing the row previews, and only Enter after that turns it on", async () => {
  const { modal, calls, entry } = editor(noteReport(false), [run("enable"), run("enable", { dry_run: false })], noteReport(true));
  const opening = modal.propertyEditorActivate(entry());
  assert.equal(modal.stage.phase, "checking");
  modal.propertyEditorOnKeyDown(key("Enter"));
  await opening;
  const preview = `ideas enable -n -f json -- ${shown.project.path}`;
  assert.deepEqual(calls, [preview], "Enter during the check runs nothing");
  assert.equal(modal.stage.previewText, "Creates sase_ideas and moves 78 tasks there. 5 notes change.");
  assert.equal(modal.status.text, "Enter turns it on · Esc cancels");
  assert.equal(modal.propertyEditorStageView().turn, "on");

  modal.propertyEditorOnKeyDown(key("Enter", { repeat: true }));
  modal.propertyEditorOnKeyDown(key("y"));
  assert.equal(calls.length, 1, "a held Enter and other keys do nothing");

  modal.propertyEditorOnKeyDown(key("Enter"));
  assert.equal(modal.pendingApply, true);
  modal.propertyEditorOnKeyDown(key("Enter"));
  modal.propertyEditorBackOut();
  assert.equal(modal.stage.phase, "running", "it cannot be left half way");
  await settled();
  assert.deepEqual(calls.slice(1), ["flush", "save", `ideas enable -f json -- ${shown.project.path}`, "show"]);
  assert.equal(modal.stage, null);
  assert.equal(modal.pendingApply, false);
  assert.equal(modal.status.text, "✓ Idea note on: created sase_ideas and moved 78 tasks there.");
  assert.equal(entry().row.value, "idea_note · sase_ideas");
});

test("the same row turns it off, and Ctrl+D leads there too", async () => {
  const warning = "sase_ideas.md has other text, so it stays";
  const kept = run("disable", { counts: { moves: 1, files: 1 }, warnings: [warning] });
  kept.switch.note = "kept";
  const { modal, calls } = editor(noteReport(true), [kept, run("disable")]);
  modal.propertyEditorOnKeyDown(key("d", { ctrlKey: true }));
  await settled();
  assert.deepEqual(calls, [`ideas disable -n -f json -- ${shown.project.path}`]);
  assert.equal(modal.stage.previewText, "Brings 1 task home and removes the idea_note key. 1 note changes.");
  assert.deepEqual(modal.propertyEditorStageView().notes, [warning]);
  modal.propertyEditorOnKeyDown(key("Escape"));
  assert.equal(modal.stage, null, "Esc changes nothing");
  assert.equal(calls.length, 1);

  await modal.propertyEditorActivate(h.propertyEditorSettingsFindEntry(modal, ROW));
  assert.equal(modal.stage.previewText, "Brings 78 tasks home and deletes sase_ideas. 5 notes change.");
});

test("a locked row says why and never runs bob", async () => {
  const reason = "mac moves tasks, not this machine";
  const { modal, calls, entry } = editor(noteReport(true, { disabled: true, reason }), []);
  await modal.propertyEditorActivate(entry());
  assert.equal(modal.stage ?? null, null);
  assert.equal(modal.refusal.message, reason);
  modal.propertyEditorOnKeyDown(key("d", { ctrlKey: true }));
  await settled();
  assert.equal(modal.refusal.message, reason);
  assert.deepEqual(calls, []);
});

test("a preview that Bob refuses cannot be run", async () => {
  const taken = { code: "name_taken", message: "sase_ideas.md is already a notebook", hint: "rename that note in Obsidian" };
  const left = (title) => ({ title, message: "two priorities" });
  const cases = [
    [run("enable", { ok: false, switch: null, error: taken }), taken.message, [taken.hint]],
    [run("enable", { cannot_apply: { code: "not_the_moving_machine", message: "mac moves tasks", hint: null } }), "mac moves tasks", []],
    [run("enable", {
      ok: false, error: { code: "tasks_left", message: "4 tasks cannot go home", hint: "repair them" },
      pairs: [{ left: ["a", "b", "c", "d"].map(left) }],
    }), "4 tasks cannot go home", ["repair them", "Stays: a — two priorities", "Stays: b — two priorities",
      "Stays: c — two priorities", "1 more task stays. bob ideas check lists every one."]],
    ["error: unrecognized subcommand", "Update bob to turn an idea note on or off here.", []],
  ];
  for (const [answer, message, notes] of cases) {
    const { modal, calls, entry } = editor(noteReport(false), [answer]);
    await modal.propertyEditorActivate(entry());
    assert.equal(modal.stage.phase, "refused", message);
    assert.equal(modal.stage.previewText, message);
    assert.deepEqual(modal.stage.notes, notes);
    modal.propertyEditorOnKeyDown(key("Enter"));
    await settled();
    assert.equal(calls.length, 1, message);
  }
});

test("a run that fails keeps its reason, and a slow one claims nothing", async () => {
  const stale = { code: "sync_failed", message: "the vault could not sync", hint: "run bob vault-sync status" };
  for (const [answer, message] of [
    [run("enable", { ok: false, error: stale }), stale.message],
    [{ killed: true }, "Bob did not answer in time. It may still have turned the idea note on."],
  ]) {
    const { modal, entry } = editor(noteReport(false), [run("enable"), answer]);
    await modal.propertyEditorActivate(entry());
    await modal.propertyEditorSaveStage();
    assert.equal(modal.stage.phase, "refused");
    assert.equal(modal.refusal.message, message);
    assert.equal(modal.pendingApply, false);
  }
});

test("nothing runs when an open note cannot be saved", async () => {
  const { modal, calls, entry } = editor(noteReport(false), [run("enable")]);
  modal.propertyPlugin.projectLifecycleSaveOpenMarkdownViews = async () => ({ ok: false, code: "save-failed", message: "not saved" });
  await modal.propertyEditorActivate(entry());
  await modal.propertyEditorSaveStage();
  assert.equal(modal.refusal.message, "not saved");
  assert.equal(calls.filter((call) => call.startsWith("ideas")).length, 1);
});

test("a change to the note checks again, and a switch made elsewhere closes the stage", async () => {
  const { modal, calls, entry } = editor(noteReport(false), [run("enable"), run("enable", { counts: { moves: 2, files: 3 } })]);
  await modal.propertyEditorActivate(entry());
  modal.propertyEditorReconcile({ ...noteReport(false), fingerprint: "sha256:edited" });
  assert.equal(modal.stage.phase, "checking");
  await settled();
  assert.match(modal.stage.previewText, /moves 2 tasks there/);
  modal.propertyEditorReconcile(noteReport(true));
  assert.equal(modal.stage, null);
  assert.equal(calls.length, 2);
});

test("a row from a bob that names no command says to update it", async () => {
  const { modal, calls, entry } = editor(noteReport(false, { action: undefined }), []);
  await modal.propertyEditorActivate(entry());
  assert.match(modal.refusal.message, /^Update bob/);
  assert.deepEqual(calls, []);
});
