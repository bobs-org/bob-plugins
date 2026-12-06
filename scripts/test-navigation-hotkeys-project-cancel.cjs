const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const {
  notices,
  helpers,
  NavigationHotkeysPlugin,
  createBulletPropertyPickerHarness,
  buildScheduleReasonConfig,
} = require("./navigation-hotkeys-harness.cjs");

function sha(text) {
  return crypto.createHash("sha256").update(String(text ?? ""), "utf8").digest("hex");
}

const PROJECT_NOTE = [
  "---",
  "type: \"[[project]]\"",
  "status: wip",
  "---",
  "- [ ] #task Ship it ^prj",
  "- [ ] #task Resident ^res",
].join("\n");

function previewReport(overrides = {}) {
  const before = PROJECT_NOTE;
  const after = PROJECT_NOTE.replace("- [ ] #task Ship it ^prj", "- [-] #task Ship it ^prj");
  return {
    schema_version: 1,
    ok: true,
    command: "cancel",
    dry_run: true,
    action: "cancel",
    project: { name: "Ship it", path: "Projects/Ship.md", from: "wip", to: "canceled" },
    stamp: "2026-08-03 14:32",
    cascade: {
      tasks: 2,
      in_progress: 0,
      next: 0,
      subprojects: [],
      notes: 1,
      rows: [
        {
          path: "Projects/Ship.md",
          line: 5,
          block_id: "prj",
          text: "- [ ] #task Ship it ^prj",
          lane: "ready",
          project: "Ship it",
          gmail: false,
          ref: false,
        },
        {
          path: "Projects/Ship.md",
          line: 6,
          block_id: "res",
          text: "- [ ] #task Resident ^res",
          lane: "ready",
          project: "Ship it",
          gmail: false,
          ref: false,
        },
      ],
    },
    pomodoro_links_removed: 0,
    dependents_unblocked: 0,
    refusal: null,
    write_images: [
      {
        path: "Projects/Ship.md",
        before_sha256: sha(before),
        after_sha256: sha(after),
      },
    ],
    commit: null,
    warnings: [],
    ...overrides,
  };
}

function installLifecycle(plugin, impl = {}) {
  const calls = { preview: [], cancel: [], settle: [], capability: 0 };
  plugin.app = plugin.app || {};
  plugin.app.plugins = {
    plugins: {
      "bob-ledger-tools": {
        api: {
          projectLifecycle: {
            version: 1,
            capability: async () => {
              calls.capability += 1;
              return impl.capability ? impl.capability() : { ok: true };
            },
            preview: async (path) => {
              calls.preview.push(path);
              return impl.preview
                ? impl.preview(path)
                : { ok: true, report: previewReport({ dry_run: true }) };
            },
            cancel: async (path, reason) => {
              calls.cancel.push({ path, reason });
              return impl.cancel
                ? impl.cancel(path, reason)
                : { ok: true, report: previewReport({ dry_run: false }) };
            },
            settle: async () => {
              calls.settle.push(true);
              return impl.settle
                ? impl.settle()
                : {
                    ok: true,
                    report: {
                      schema_version: 1,
                      ok: true,
                      events: [{ kind: "cascade_canceled", tasks: 2 }],
                    },
                  };
            },
          },
        },
      },
    },
  };
  return calls;
}

function openProjectCancelPicker(options = {}) {
  const harness = createBulletPropertyPickerHarness({
    config: buildScheduleReasonConfig(),
    baseDate: new Date(2026, 7, 3),
    now: new Date(2026, 7, 3, 14, 32),
    content: options.content || PROJECT_NOTE,
    cursor: options.cursor || { line: 4, ch: 0 },
    file: options.file || { path: "Projects/Ship.md", basename: "Ship", extension: "md" },
    app: options.app,
  });
  const calls = installLifecycle(harness.plugin, options.lifecycle);
  if (options.vault) {
    harness.plugin.app.vault = options.vault;
  }
  assert.equal(harness.open(options.open || {}), true);
  return { harness, calls, picker: harness.plugin.activeBulletPropertyPicker };
}

test("getCancelTaskRowTitle names a project cancel", () => {
  assert.equal(
    helpers.getCancelTaskRowTitle({ kind: "project", openCount: 1, count: 1 }),
    "Cancel project",
  );
});

test("getCancelReasonHints arm, disable, and name Cancel project", () => {
  assert.deepEqual(helpers.getCancelReasonHints({ empty: true, project: true }), [
    { keys: ["↵"], label: "Cancel project" },
    { keys: ["esc"], label: "Keep open" },
  ]);
  assert.deepEqual(
    helpers.getCancelReasonHints({
      arming: true,
      armingLabel: "↵ again to cancel 16 tasks",
    }),
    [
      { keys: ["↵"], label: "↵ again to cancel 16 tasks" },
      { keys: ["esc"], label: "Keep open" },
    ],
  );
  assert.deepEqual(helpers.getCancelReasonHints({ disabled: true }), [
    { keys: ["↵"], label: "Can't cancel" },
    { keys: ["esc"], label: "Keep open" },
  ]);
});

test("describeCancelTaskRow marks a lone ^prj as a project cancel", () => {
  const description = helpers.describeCancelTaskRow(PROJECT_NOTE, { cursorLine: 4 });
  assert.equal(description.kind, "project");
  assert.equal(description.fromStatus, "Ready");
  assert.match(description.detail, /takes its work with it/);
});

test("project cancel copy, arming, settle chip, and mail targets follow Design", () => {
  assert.equal(helpers.projectCancelScopePhrase(1, 0), "takes its 1 open task with it");
  assert.equal(helpers.projectCancelScopePhrase(2, 0), "takes its 2 open tasks with it");
  assert.equal(
    helpers.projectCancelScopePhrase(2, 3),
    "takes its 2 open tasks and 3 sub-projects with it",
  );
  const small = previewReport();
  assert.equal(helpers.projectCancelNeedsArming(small), false);
  const large = previewReport({
    cascade: { ...small.cascade, tasks: 16, notes: 1, subprojects: [] },
  });
  assert.equal(helpers.projectCancelNeedsArming(large), true);
  assert.equal(helpers.projectCancelArmingHint(large), "↵ again to cancel 16 tasks");
  const tree = previewReport({
    cascade: {
      ...small.cascade,
      tasks: 4,
      notes: 2,
      subprojects: ["Child"],
    },
  });
  assert.equal(helpers.projectCancelNeedsArming(tree), true);
  assert.equal(
    helpers.projectCancelArmingHint(tree),
    "↵ again to cancel 4 tasks across 1 sub-projects",
  );
  const rows = helpers.formatProjectCancelStageRows(
    previewReport({
      cascade: {
        tasks: 35,
        in_progress: 2,
        next: 3,
        subprojects: ["Alpha", "Beta"],
        notes: 3,
        rows: [
          { path: "Projects/Ship.md", line: 5, gmail: true, text: "- [ ] #task Mail ^mail", ref: false },
          { path: "Projects/Ship.md", line: 6, gmail: false, text: "- [ ] #task Read ^read", ref: true },
        ],
      },
    }),
  );
  assert.equal(rows[0].title, "📁 Takes 35 open tasks with it");
  assert.equal(rows[0].detail, "2 In Progress · 3 Next · 30 more");
  assert.equal(rows[1].title, "🧩 Across 2 sub-projects");
  assert.match(rows[2].title, /Each logs 📁 project canceled · Ship it/);
  assert.match(rows[3].title, /✉ 1 Gmail task/);
  assert.match(rows[4].title, /📚 1 reading task/);
  const notice = helpers.formatProjectCancelNotice(
    previewReport({
      cascade: { tasks: 2, in_progress: 1, next: 0, subprojects: ["Child"], notes: 2, rows: [] },
      pomodoro_links_removed: 1,
      dependents_unblocked: 2,
    }),
  );
  assert.equal(
    notice.text,
    "⊘ Cancelled Ship it · 2 tasks with it · Alt+] on ^prj restores them",
  );
  assert.ok(notice.chips.includes("1 In Progress"));
  assert.ok(notice.chips.includes("1 sub-project"));
  assert.equal(
    helpers.formatProjectSettleChip({
      events: [{ kind: "cascade_canceled", tasks: 2 }],
    }),
    "took 2 open tasks with it",
  );
  assert.equal(
    helpers.mailCloseTargetsFromProjectCascade(
      previewReport({
        cascade: {
          tasks: 1,
          in_progress: 0,
          next: 0,
          subprojects: [],
          notes: 1,
          rows: [
            {
              path: "Projects/Ship.md",
              line: 5,
              gmail: true,
              text: "- [ ] #task Mail ^mail",
            },
          ],
        },
      }),
    )[0].line,
    5,
  );
  assert.equal(
    helpers.PROJECT_CANCEL_FALLBACK_CHIP,
    "its open tasks follow on the next projects sync",
  );
});

test("the Task Card cancel row on a lone ^prj is Cancel project", () => {
  const { picker } = openProjectCancelPicker();
  const item = picker.propertyItems.find((row) => row.kind === "cancel-task");
  assert.ok(item);
  assert.equal(item.title, "Cancel project");
  assert.equal(item.cancelKind, "project");
  const row = picker.taskCardModel.rows.find((entry) => entry.id === "cancel");
  assert.equal(row.label, "Cancel project");
  picker.close();
});

test("project cancel stage loads bob's preview, refuses, and arms large cascades", async () => {
  const { picker } = openProjectCancelPicker();
  picker.showCancelReasonStage(
    picker.propertyItems.find((row) => row.kind === "cancel-task"),
  );
  assert.equal(picker.stage, "cancel-reason");
  await picker.projectCancelPreviewPromise;
  assert.equal(picker.pendingCancel.previewStatus, "ready");
  assert.equal(picker.getCancelReasonSubtitle().includes("takes its 2 open tasks with it"), true);
  const items = picker.getFilteredItems();
  assert.equal(items[0].kind, "project-cancel-preview");
  assert.match(items[0].title, /Takes 2 open tasks with it/);
  assert.equal(items[items.length - 1].kind, "cancel-reason-preview");
  picker.close();

  const refused = openProjectCancelPicker({
    lifecycle: {
      preview: async () => ({
        ok: false,
        code: "cycle",
        message: "project-parent cycle",
        detail: "fix the parent",
      }),
    },
  });
  refused.picker.showCancelReasonStage(
    refused.picker.propertyItems.find((row) => row.kind === "cancel-task"),
  );
  await refused.picker.projectCancelPreviewPromise;
  assert.equal(refused.picker.pendingCancel.previewStatus, "refused");
  assert.match(refused.picker.pendingCancel.refusal, /project-parent cycle/);
  assert.equal(await refused.picker.confirmCancelReason({ empty: true, reason: "" }), false);
  refused.picker.close();

  const large = openProjectCancelPicker({
    lifecycle: {
      preview: async () => ({
        ok: true,
        report: previewReport({
          cascade: { ...previewReport().cascade, tasks: 16, notes: 1, subprojects: [] },
        }),
      }),
    },
  });
  large.picker.showCancelReasonStage(
    large.picker.propertyItems.find((row) => row.kind === "cancel-task"),
  );
  await large.picker.projectCancelPreviewPromise;
  assert.equal(large.picker.pendingCancel.needsArming, true);
  assert.equal(await large.picker.confirmCancelReason({ empty: true, reason: "" }), false);
  assert.equal(large.picker.pendingCancel.armed, true);
  large.picker.close();
});

test("project cancel apply snapshots write_images and offers guarded Undo", async () => {
  notices.length = 0;
  const before = PROJECT_NOTE;
  const after = PROJECT_NOTE.replace("- [ ] #task Ship it ^prj", "- [-] #task Ship it ^prj");
  const file = { path: "Projects/Ship.md" };
  let disk = before;
  const vault = {
    adapter: {
      exists: async () => true,
      readBinary: async () => Buffer.from(disk, "utf8"),
    },
    getAbstractFileByPath: (path) => (path === file.path ? file : null),
    cachedRead: async () => disk,
  };
  const undoCalls = [];
  const { picker, calls, harness } = openProjectCancelPicker({ vault });
  harness.plugin.showGuardedUndoNotice = (...args) => {
    undoCalls.push(args);
    return { noticeEl: null };
  };
  picker.showCancelReasonStage(
    picker.propertyItems.find((row) => row.kind === "cancel-task"),
  );
  await picker.projectCancelPreviewPromise;
  const applied = await picker.confirmCancelReason({ empty: true, reason: "" });
  assert.equal(applied, true);
  assert.equal(calls.cancel.length, 1);
  assert.equal(calls.cancel[0].path, "Projects/Ship.md");
  disk = after;
  const restore = await helpers.projectCancelBuildUndoRestores(
    { vault },
    [{ path: "Projects/Ship.md", text: before, sha256: sha(before), missing: false }],
    previewReport({ dry_run: false, write_images: [{ path: "Projects/Ship.md", before_sha256: sha(before), after_sha256: sha(after) }] }),
  );
  assert.equal(restore.ok, true);
  assert.equal(restore.restores.length, 1);
  assert.equal(restore.restores[0].before, before);
  assert.equal(restore.restores[0].after, after);
  picker.close();
});

test("missing lifecycle capability falls back and settle failure chips the notice", async () => {
  const { picker } = openProjectCancelPicker({
    lifecycle: { capability: async () => ({ ok: false, code: "unsupported" }) },
  });
  picker.showCancelReasonStage(
    picker.propertyItems.find((row) => row.kind === "cancel-task"),
  );
  await picker.projectCancelPreviewPromise;
  assert.equal(picker.pendingCancel.delegate, false);
  assert.equal(picker.pendingCancel.fallback, true);
  picker.close();

  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {};
  const fallback = await plugin.runPostCancelEffects({
    identities: [{ path: "Projects/Ship.md", blockId: "prj" }],
  });
  assert.equal(fallback.fallbackChip, helpers.PROJECT_CANCEL_FALLBACK_CHIP);

  const settledPlugin = new NavigationHotkeysPlugin();
  installLifecycle(settledPlugin);
  const settled = await settledPlugin.runPostCancelEffects({
    identities: [{ path: "Projects/Ship.md", blockId: "prj" }],
  });
  assert.equal(settled.cascadeChip, "took 2 open tasks with it");
  assert.equal(settled.fallbackChip, "");
});

test("move picker drops a closed ^prj destination and parse uses bob's hint", async () => {
  const closed = [
    "---",
    "type: \"[[project]]\"",
    "status: wip",
    "---",
    "- [-] #task Done project ^prj",
  ].join("\n");
  const parsed = helpers.parseTaskMoveDestinationFrontmatter(closed);
  assert.equal(parsed.valid, false);
  assert.equal(parsed.error, helpers.PROJECT_CANCEL_CLOSED_DESTINATION_HINT);

  const terminal = helpers.parseTaskMoveDestinationFrontmatter(
    ["---", "type: \"[[project]]\"", "status: done", "---", "- [x] #task Done ^prj"].join("\n"),
  );
  assert.equal(terminal.valid, false);
  assert.equal(terminal.error, helpers.PROJECT_CANCEL_CLOSED_DESTINATION_HINT);

  const file = { path: "Projects/Closed.md", basename: "Closed" };
  const now = new Date(2026, 6, 10, 12);
  const app = {
    metadataCache: {
      getFileCache: () => ({
        frontmatter: { type: "[[project]]", status: "wip" },
      }),
    },
    vault: { cachedRead: async () => closed },
  };
  const initial = helpers.getFileChildNoteInfo(app, file, now);
  const hydrated = await helpers.hydrateTaskMoveDestinationSchedules(
    app,
    [{ file, noteInfo: initial }],
    now,
  );
  assert.equal(hydrated.length, 0);
});

test("relation cancel copy flips; complete copy stays open", () => {
  assert.equal(
    helpers.relationLabelCancelConsequenceStrip(
      { kind: "relation-label", label: "duplicate of" },
      {
        preview: {
          sources: [{ text: "Ship it", blockId: "prj", projectOpenTasks: 2, projectOpenSubprojects: 1 }],
          cancels: [{ text: "Ship it", blockId: "prj", projectOpenTasks: 2, projectOpenSubprojects: 1 }],
        },
      },
    ),
    "⊘ Cancels “Ship it” · removes its links from today's open Pomodoros · unblocks dependents · takes its 2 open tasks and 1 sub-project with it",
  );
  assert.equal(
    helpers.relationLabelCancelConsequenceStrip(
      { kind: "relation-label", label: "implemented by" },
      {
        preview: {
          completes: [{ text: "Ship it", projectOpenTasks: 2 }],
          cancels: [],
        },
      },
    ),
    "✓ Completes “Ship it” · unblocks dependents · offers successors · its 2 open tasks stay open",
  );
});
