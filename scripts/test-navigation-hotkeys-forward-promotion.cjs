const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const {
  notices,
  NavigationHotkeysPlugin,
  helpers,
  TransactionEditor,
  parseFrontmatterFromContent,
} = require("./navigation-hotkeys-harness.cjs");

function promotionDailyPath(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}/${year}${month}${day}.md`;
}

function createProjectForwardHarness(options) {
  const sourcePath = options.sourcePath || "Areas/Work.md";
  const sourceBasename = sourcePath.replace(/\.md$/i, "").split("/").pop();
  const sourceFile = { path: sourcePath, basename: sourceBasename, extension: "md" };
  const templatePath = "_templates/new_project.md";
  const templateFile = { path: templatePath, basename: "new_project", extension: "md" };
  const templateContent = [
    "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj",
    "",
    "## Tasks",
    "",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION)",
  ].join("\n");
  const fileByPath = {
    [sourcePath]: sourceFile,
    [templatePath]: templateFile,
    "area.md": { path: "area.md", basename: "area", extension: "md" },
    "project.md": { path: "project.md", basename: "project", extension: "md" },
  };
  const contents = {
    [sourcePath]: options.sourceContent,
    [templatePath]: templateContent,
  };
  for (const extra of options.extraFiles || []) {
    const basename = extra.path.replace(/\.md$/i, "").split("/").pop();
    fileByPath[extra.path] = { path: extra.path, basename, extension: "md" };
    contents[extra.path] = extra.content;
  }
  const sourceLines = String(options.sourceContent || "").split(/\r?\n/);
  const cursorLine =
    options.cursorLine !== undefined
      ? options.cursorLine
      : sourceLines.findIndex((line) => /#task/.test(line));
  const editor = new TransactionEditor(options.sourceContent, {
    line: cursorLine < 0 ? 0 : cursorLine,
    ch: 0,
  });
  const view = {
    file: sourceFile,
    editor,
    save:
      options.save ||
      (async () => {
        contents[sourcePath] = editor.getValue();
      }),
  };
  const plugin = new NavigationHotkeysPlugin();
  plugin.promotionTodayForTests = options.today || new Date(2026, 8, 30);
  plugin.app = {
    workspace: {
      getLeavesOfType: () => options.leaves || [],
      getActiveViewOfType: () => null,
    },
    vault: {
      process:
        options.process ||
        (async (file, fn) => {
          const next = fn(contents[file.path]);
          contents[file.path] = next;
          return next;
        }),
      read:
        options.read ||
        (async (file) => {
          if (!Object.prototype.hasOwnProperty.call(contents, file.path)) {
            throw new Error(`missing ${file.path}`);
          }
          return contents[file.path];
        }),
      cachedRead:
        options.cachedRead ||
        (async (file) => {
          if (!Object.prototype.hasOwnProperty.call(contents, file.path)) {
            throw new Error(`missing ${file.path}`);
          }
          return contents[file.path];
        }),
      getMarkdownFiles: () => Object.values(fileByPath),
      getAbstractFileByPath: (path) => fileByPath[path] || null,
      getRoot: () => "",
    },
    fileManager: {
      processFrontMatter:
        options.processFrontMatter ||
        (async (file, fn) => {
          const frontmatter = {};
          fn(frontmatter);
          return frontmatter;
        }),
    },
    metadataCache: {
      getBacklinksForFile: () => ({ data: options.backlinks || {} }),
      getFirstLinkpathDest: (linkText, source) => {
        const name = String(linkText || "")
          .replace(/\.md$/i, "")
          .split("/")
          .pop();
        const matches = Object.values(fileByPath).filter(
          (file) => file.basename === name,
        );
        if (matches.length === 1) {
          return matches[0];
        }
        if (name === "area" || name === "project") {
          return fileByPath[`${name}.md`] || null;
        }
        return matches[0] || null;
      },
      getFileCache: (file) => {
        if (!file) {
          return null;
        }
        if (options.frontmatterByPath && options.frontmatterByPath[file.path]) {
          return { frontmatter: options.frontmatterByPath[file.path] };
        }
        if (file.path === sourcePath) {
          return { frontmatter: { type: "[[area]]" } };
        }
        return { frontmatter: parseFrontmatterFromContent(contents[file.path]) };
      },
    },
  };
  const createdArgs = [];
  const templater = {
    create_new_note_from_template: async (
      template,
      folder,
      basename,
      open,
    ) => {
      createdArgs.push({ template, folder, basename, open });
      const createdPath = `${basename}.md`;
      const createdFile = {
        path: createdPath,
        basename,
        extension: "md",
      };
      fileByPath[createdPath] = createdFile;
      contents[createdPath] = contents[templatePath];
      if (options.onCreate) {
        options.onCreate(createdFile);
      }
      return createdFile;
    },
  };
  plugin.app.plugins = {
    plugins: { "templater-obsidian": { templater } },
  };
  plugin.getOpenMarkdownEditorForPath =
    options.getOpenEditor ||
    ((lookupPath) => {
      const leaves = options.leaves || [];
      const leaf = leaves.find(
        (candidate) =>
          candidate &&
          candidate.view &&
          candidate.view.file &&
          candidate.view.file.path === lookupPath,
      );
      return leaf && leaf.view ? leaf.view.editor || null : null;
    });
  plugin.pickSuccessorOffers =
    options.pickSuccessorOffers || (async () => null);
  plugin.focusTaskMoveDestination = async () => true;
  plugin.landOnTask = options.landOnTask || (async () => ({ ok: true, line: 0 }));
  const trashCalls = [];
  plugin.app.fileManager.trashFile =
    options.trashFile ||
    (async (file) => {
      trashCalls.push(file.path);
      delete contents[file.path];
      delete fileByPath[file.path];
    });
  return { plugin, editor, view, contents, fileByPath, sourceFile, templateFile, createdArgs, trashCalls };
}

test("promotion successor rows enumerate, classify, and key offers", () => {
  const content = [
    "---",
    'type: "[[project]]"',
    "---",
    "",
    "- [ ] #task #prj Ship it #hide ^prj",
    "",
    "## Tasks",
    "",
    "- [ ] #task Design ^design",
    "- [ ] #task Test",
    "  - nested note",
    "- [x] #task Done already ^done",
    "- [?] #task Blocked one",
    "- [ ] #task Future [scheduled:: 2099-01-01]",
    "- [ ] #task Hidden one #hide",
    "- [ ] #task (REPLACE WITH TASK DESCRIPTION)",
    "- plain note",
    "- [ ] plain checkbox",
  ].join("\n");
  const plan = helpers.planPromotionSuccessorRows(content, {
    projectPath: "Work_ship.md",
    today: new Date(2026, 8, 30),
    liveLinkedIds: new Set(),
    destinationLabel: "BUILD",
  });
  const byText = new Map(plan.rows.map((row) => [row.text, row]));
  assert.ok(byText.has("Design"));
  assert.ok(byText.has("Test"));
  assert.ok(![...byText.keys()].some((text) => /Done already/.test(text)));
  assert.equal(byText.get("Blocked one").selectable, false);
  assert.equal(byText.get("Blocked one").mutedReason, "blocked");
  assert.match(byText.get("Future").mutedReason, /scheduled/);
  assert.equal(byText.get("Future").selectable, false);
  assert.equal(plan.folded.hidden, 1);
  assert.equal(byText.get("Design").key, "Work_ship.md#^design");
  assert.match(byText.get("Test").key, /^Work_ship\.md@[0-9a-f]{8}$/);
  assert.equal(byText.get("Test").needsBlockId, true);
  assert.equal(byText.get("Design").needsBlockId, false);
});

test("promotion successor keys disambiguate duplicate digests", () => {
  const content = [
    "- [ ] #task #prj Ship ^prj",
    "## Tasks",
    "- [ ] #task Repeat",
    "- [ ] #task Repeat",
  ].join("\n");
  const plan = helpers.planPromotionSuccessorRows(content, {
    projectPath: "P.md",
    today: new Date(2026, 8, 30),
    liveLinkedIds: new Set(),
  });
  assert.equal(plan.rows.length, 2);
  assert.notEqual(plan.rows[0].key, plan.rows[1].key);
  assert.match(plan.rows[1].key, /~2$/);
});

test("promotion planned links find the anchor in ledger order", () => {
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const files = [{ path: "Areas/Work.md" }, { path: todayPath }, { path: "Work_ship.md" }];
  const index = helpers.createProjectPromotionLinkIndex(files);
  const content = [
    "## Pomodoros",
    "",
    "- [ ] (**0930-1000** [t:: 30m])",
    "  - [[Areas/Work#^ship]]",
    "- [ ] () — BUILD",
    "  - [[Areas/Work#^ship]]",
  ].join("\n");
  const links = helpers.findPromotionPlannedLinks(content, todayPath, {
    sourcePath: "Areas/Work.md",
    sourceBlockId: "ship",
    fileIndex: index,
  });
  assert.equal(links.length, 2);
  assert.equal(links[0].entryLine < links[1].entryLine, true);
});

test("promotion picker model carries title, predecessor, group, and keys", () => {
  const rows = [
    { key: "P.md#^a", text: "Alpha", notePath: "P.md", status: "*", destinationLabel: "BUILD", needsBlockId: false, selectable: true, line: 1, rawLine: "- [*] #task Alpha ^a", blockId: "a" },
    { key: "P.md@1234abcd", text: "Beta", notePath: "P.md", status: " ", destinationLabel: "BUILD", needsBlockId: true, selectable: true, line: 2, rawLine: "- [ ] #task Beta", blockId: null },
  ];
  const model = helpers.buildPromotionSuccessorModel(
    { rows, folded: { hidden: 1, alreadyPlanned: 2 } },
    { sourcePath: "S.md", sourceBlockId: "s", sourceDescription: "Source task", projectPath: "P.md", projectDescription: "Proj", destinationLabel: "BUILD" },
  );
  assert.equal(model.title, "Promoted to project · pull in successors");
  assert.equal(model.predecessors.length, 1);
  assert.equal(model.groups.length, 1);
  assert.equal(model.groups[0].group, "project");
  assert.equal(model.groups[0].folded.hidden, 1);
  assert.equal(model.groups[0].folded.alreadyPlanned, 2);
  assert.equal(model.budget, null);
});

test("promotion notice line 2 covers every row of the table", () => {
  assert.match(helpers.buildPromotionNoticeLine2({ picks: [{ text: "Hide history" }], anchorLabel: "BUILD" }), /Next in BUILD/);
  assert.match(helpers.buildPromotionNoticeLine2({ picks: [{ text: "A" }, { text: "B" }], anchorLabel: "BUILD" }), /2 Next in BUILD/);
  assert.match(
    helpers.buildPromotionNoticeLine2({ picks: [], anchorLabel: "BUILD", offerCount: 2 }),
    /Removed the BUILD link/,
  );
  assert.match(helpers.buildPromotionNoticeLine2({ picks: [], anchorLabel: "BUILD", blocked: true }), /project is Blocked/);
  assert.match(helpers.buildPromotionNoticeLine2({ picks: [], anchorLabel: "BUILD", nothingOfferable: true }), /no project tasks/);
  assert.match(
    helpers.buildPromotionNoticeLine2({ picks: [{ text: "A" }], anchorLabel: "BUILD", notPulledCount: 1 }),
    /not pulled in/,
  );
  assert.match(
    helpers.buildPromotionNoticeLine2({ picks: [{ text: "A" }], anchorLabel: "BUILD", moreRemovedCount: 1 }),
    /more Pomodoro link removed/,
  );
  assert.match(
    helpers.buildPromotionNoticeLine2({ picks: [{ text: "A" }], anchorLabel: "BUILD", refusedCount: 1 }),
    /couldn't link 1/,
  );
});

test("promotion history rewrites references one-to-one to #^prj", () => {
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const files = [{ path: "Areas/Work.md" }, { path: todayPath }, { path: "Work_ship.md" }];
  const index = helpers.createProjectPromotionLinkIndex(files);
  const content = ["## Pomodoros", "", "- [x] (**0900-0930**)", "  - [[Areas/Work#^ship]]", "See [[Areas/Work#^ship]] in prose"].join("\n");
  const result = helpers.planPromotionHistoryRewrites(content, todayPath, {
    sourcePath: "Areas/Work.md",
    sourceBlockId: "ship",
    projectBasename: "Work_ship",
    fileIndex: index,
  });
  assert.equal(result.changed, true);
  assert.match(result.content, /\[\[Work_ship#\^prj\]\]/);
  assert.doesNotMatch(result.content, /Areas\/Work#\^ship/);
});

test("PS1 promotion offers the new tasks and links only the pick", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const sourceContent = [
    "---", 'type: "[[area]]"', "---", "", "## Tasks", "",
    "- [*] #task Command-mode improvements ^command-mode-improvements",
    "\t- [ ] Hide command history and sort commands based on recently used.",
    "\t- [ ] Add support for bulk commands.",
  ].join("\n");
  const harness = createProjectForwardHarness({
    sourcePath: "bob.md",
    sourceContent,
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**1510-1600** [t:: 50m]) — BUILD", "\t- [[bob#^command-mode-improvements]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async (model) => {
      assert.equal(model.title, "Promoted to project · pull in successors");
      const selectable = model.groups[0].rows.filter((row) => row.selectable);
      assert.equal(selectable.length, 2);
      return { picks: [{ key: selectable[0].key }] };
    },
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(harness.createdArgs[0].open, false);
  const createdPath = "bob_command_mode_improvements.md";
  const projectContent = harness.contents[createdPath];
  assert.match(projectContent, /\^/);
  assert.match(harness.contents[todayPath], new RegExp(`\\[\\[${createdPath.replace(/\.md$/, "")}#\\^`));
  assert.doesNotMatch(harness.contents["bob.md"], /Command-mode improvements/);
  assert.doesNotMatch(harness.contents[todayPath], /\[\[bob#\^command-mode-improvements\]\]/);
  assert.match(notices.at(-1), /Next in BUILD/);
});

test("PS3 Esc consumes the anchor without linking", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const sourceContent = ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design", "\t- [ ] Test"].join("\n");
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent,
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]", "- [ ] () — OTHER", "  - other link"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async () => null,
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.doesNotMatch(harness.contents[todayPath], /Areas\/Work#\^ship/);
  assert.match(harness.contents[todayPath], /OTHER/);
  assert.match(notices.at(-1), /not pulled in/);
});

test("PS4 template placeholder consumes without a picker", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  let pickerCalled = false;
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async () => { pickerCalled = true; return null; },
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(pickerCalled, false);
  assert.doesNotMatch(harness.contents[todayPath], /Areas\/Work#\^ship/);
  assert.doesNotMatch(harness.contents[todayPath], /#\^prj/);
  assert.match(notices.at(-1), /no project tasks to pull in/);
});

test("PS5 blocked project offers nothing and consumes links", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  let pickerCalled = false;
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it [scheduled:: 2099-01-01] ^ship", "\t- [ ] Design"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async () => { pickerCalled = true; return null; },
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(pickerCalled, false);
  assert.match(notices.at(-1), /project is Blocked/);
});

test("PS6 no planned link leaves children untouched", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  let pickerCalled = false;
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - unrelated"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async () => { pickerCalled = true; return null; },
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(pickerCalled, false);
  assert.match(harness.contents["Work_ship.md"], /Design/);
});

test("PS7 struck, closed, prose, past, and later links are handled", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const laterPath = promotionDailyPath(new Date(2026, 9, 1));
  const pastPath = promotionDailyPath(new Date(2026, 8, 29));
  const sourceContent = ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design"].join("\n");
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent,
    today,
    extraFiles: [
      { path: todayPath, content: ["## Pomodoros", "", "- [x] (**0900-0930**)", "  - [[Areas/Work#^ship]]", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]", "  See [[Areas/Work#^ship]] in prose"].join("\n") },
      { path: laterPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") },
      { path: pastPath, content: ["## Pomodoros", "", "- [x] (**0900-0930**)", "  - [[Areas/Work#^ship]]"].join("\n") },
    ],
    backlinks: {},
    pickSuccessorOffers: async () => null,
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.match(harness.contents[todayPath], /\[\[Work_ship#\^prj\]\]/);
  assert.doesNotMatch(harness.contents[laterPath], /Areas\/Work#\^ship/);
});

test("PS9 lagging open editor completes with open:false and late open", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const sourceContent = ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design", "\t- [ ] Test"].join("\n");
  const projectEditor = new TransactionEditor("", { line: 0, ch: 0 });
  const projectLeaf = { view: { file: null, editor: projectEditor } };
  let sourceReadsAfterCreate = 0;
  let created = false;
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent,
    today,
    leaves: [projectLeaf],
    onCreate: (file) => { created = true; projectLeaf.view.file = file; },
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async () => null,
    getOpenEditor: (lookupPath) => {
      if (created && lookupPath === "Areas/Work.md") sourceReadsAfterCreate += 1;
      if (lookupPath === "Areas/Work.md") return harness.editor;
      return null;
    },
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(harness.createdArgs[0].open, false);
  assert.doesNotMatch(harness.contents["Areas/Work.md"], /Ship it/);
});

test("PS11 source change during pick trashes the note", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async () => {
      harness.contents["Areas/Work.md"] = harness.contents["Areas/Work.md"].replace("Ship it", "Changed it");
      return null;
    },
  });
  harness.plugin.app.fileManager.trashFile = async (file) => {
    delete harness.contents[file.path];
    delete harness.fileByPath[file.path];
  };
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.match(notices.at(-1), /nothing was promoted/);
  assert.equal(Object.prototype.hasOwnProperty.call(harness.contents, "Work_ship.md"), false);
});

test("PS13 lossy children and unresolvable Depends-On create nothing", async () => {
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  notices.length = 0;
  const missing = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "  - \u26d3\ufe0f **DEPENDS ON:** [[Missing#^gone]]"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
  });
  assert.equal(await missing.plugin.createProjectNoteFromTask(missing.editor, missing.view), false);
  assert.match(notices.at(-1), /nothing was promoted/);
  assert.equal(Object.prototype.hasOwnProperty.call(missing.contents, "Work_ship.md"), false);
});

test("PS2 picking both keeps the sub-bullet under the first", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design", "\t- [ ] Test"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**) — BUILD", "  - [[Areas/Work#^ship]]", "    - child kept once"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async (model) => {
      const selectable = model.groups[0].rows.filter((row) => row.selectable);
      return { picks: selectable.map((row) => ({ key: row.key })) };
    },
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  const lines = harness.contents[todayPath].split("\n");
  const firstLink = lines.findIndex((line) => /Work_ship#\^/.test(line));
  assert.ok(firstLink >= 0);
  assert.match(lines[firstLink + 1], /child kept once/);
  assert.match(notices.at(-1), /2 Next in BUILD/);
});

test("PS10 concurrent note edits still apply picks by key", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design", "\t- [ ] Test"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async (model) => {
      const selectable = model.groups[0].rows.filter((row) => row.selectable);
      harness.contents["Work_ship.md"] = ["---", "task_count: 2", "---", "", harness.contents["Work_ship.md"]].join("\n");
      harness.contents[todayPath] = ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]", "  - unrelated"].join("\n");
      return { picks: selectable.map((row) => ({ key: row.key })) };
    },
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.match(harness.contents[todayPath], /Work_ship#\^/);
});

test("PS12 deleted pick applies the rest with a refusal suffix", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design", "\t- [ ] Test"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async (model) => {
      const selectable = model.groups[0].rows.filter((row) => row.selectable);
      const victim = selectable[1] ? selectable[1].text : selectable[0].text;
      harness.contents["Work_ship.md"] = harness.contents["Work_ship.md"].split("\n").filter((line) => !line.includes(victim)).join("\n");
      return { picks: selectable.map((row) => ({ key: row.key })) };
    },
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.match(notices.at(-1), /couldn't link 1/);
});

test("PS14 picker model shape and retarget off", async () => {
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  let seenModel = null;
  let seenOptions = null;
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design", "\t- [ ] Design"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async (model, options) => { seenModel = model; seenOptions = options; return null; },
  });
  const originalPick = harness.plugin.pickSuccessorOffers;
  harness.plugin.pickSuccessorOffers = async (model, options) => {
    seenOptions = options;
    return originalPick(model, options);
  };
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.ok(seenModel);
  assert.equal(seenOptions.retarget, false);
  assert.equal(seenModel.budget, null);
  assert.deepEqual(seenModel.jump, { supported: true });
});

test("a promotion pin lands on the successor instead of ^prj", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const landCalls = [];
  const focusCalls = [];
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design", "\t- [ ] Test"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async (model) => {
      const design = model.groups[0].rows.find((row) => /Design/i.test(String(row.text || "")));
      assert.ok(design, "expected the Design offer");
      assert.deepEqual(model.jump, { supported: true });
      return { picks: [{ key: design.key }], jump: { key: design.key } };
    },
    landOnTask: async (target) => {
      landCalls.push(target);
      return { ok: true, line: 0 };
    },
  });
  const originalFocus = harness.plugin.focusTaskMoveDestination;
  harness.plugin.focusTaskMoveDestination = async (...args) => {
    focusCalls.push(args);
    return originalFocus(...args);
  };
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(landCalls.length, 1, "the pin lands on the successor");
  assert.equal(focusCalls.length, 0, "a pin skips the ^prj landing");
  assert.equal(landCalls[0].path, "Work_ship.md");
  assert.match(String(landCalls[0].label || landCalls[0].description || ""), /Design/i);
});

test("promotion without a pin still lands on ^prj", async () => {
  const today = new Date(2026, 8, 30);
  const todayPath = promotionDailyPath(today);
  const landCalls = [];
  const focusCalls = [];
  const harness = createProjectForwardHarness({
    sourcePath: "Areas/Work.md",
    sourceContent: ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design"].join("\n"),
    today,
    extraFiles: [{ path: todayPath, content: ["## Pomodoros", "", "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]"].join("\n") }],
    backlinks: {},
    pickSuccessorOffers: async (model) => ({ picks: [{ key: model.groups[0].rows[0].key }] }),
    landOnTask: async (target) => {
      landCalls.push(target);
      return { ok: true, line: 0 };
    },
  });
  const originalFocus = harness.plugin.focusTaskMoveDestination;
  harness.plugin.focusTaskMoveDestination = async (...args) => {
    focusCalls.push(args);
    return originalFocus(...args);
  };
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(landCalls.length, 0);
  assert.equal(focusCalls.length, 1);
  assert.equal(focusCalls[0][1].blockId, "prj");
});

function incidentPromotionSource(options = {}) {
  const ending = options.lineEnding || "\n";
  const extraChildren = Array.isArray(options.extraChildren) ? options.extraChildren : [];
  return [
    "---",
    'type: "[[area]]"',
    "---",
    "",
    "## Tasks",
    "",
    "- [ ] #task Finish full v1 draft of blog post! [id:: sase_blog__v1-draft] ^v1-draft",
    "\t- 🧱 **BLOCKS:** [[#^intro-v1]] • [[other#^prj]]",
    "\t- ⛓️ **DEPENDS ON:** [[done/x#^a]]",
    "\t- 🪢 **LINKED FROM:** [[#^mv]] (💬 mentions)",
    "\t- 🪢 **LINKS:** inspired by [[#^keep]]",
    ...extraChildren,
    ...(options.includeNote === false ? [] : ["\t- a leftover note"]),
    "- [?] #task Dependent ^dep",
    "\t- ⛓️ **DEPENDS ON:** [[#^v1-draft]]",
    "- [ ] #task Mentions the draft [[#^v1-draft]] ^mention",
    "- [ ] #task Keep this ^keep",
    "- [ ] #task Move helper ^mv",
  ].join(ending);
}

function incidentPromotionExtras() {
  return [
    { path: "done/x.md", content: "- [x] #task Wrote the introduction ^a\n" },
    { path: "other.md", content: "- [ ] #task #prj Other #hide ^prj\n" },
    { path: "elsewhere.md", content: "See [[sase_blog#^v1-draft]]\n" },
  ];
}

function incidentPromotionBacklinks() {
  return {
    "sase_blog.md": [
      { original: "[[#^v1-draft]]", link: "#^v1-draft" },
    ],
    "elsewhere.md": [
      { original: "[[sase_blog#^v1-draft]]", link: "sase_blog#^v1-draft" },
    ],
  };
}

function projectLifecycleChildren(content) {
  const lines = String(content || "").split(/\r?\n/);
  const prj = lines.findIndex((line) => /\^prj\s*$/.test(line) || /\^prj\s/.test(line));
  if (prj < 0) return [];
  const parentWidth = (lines[prj].match(/^\s*/) || [""])[0].length;
  const children = [];
  for (let index = prj + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (line.trim() === "") {
      if (children.length > 0) break;
      continue;
    }
    if (/^##\s/.test(line)) break;
    const width = (line.match(/^\s*/) || [""])[0].length;
    if (width <= parentWidth) break;
    children.push(line);
  }
  return children;
}

test("promotion drops BLOCKS and LINKED FROM, carries LINKS, and removes the source task", async () => {
  notices.length = 0;
  const harness = createProjectForwardHarness({
    sourcePath: "sase_blog.md",
    sourceContent: incidentPromotionSource(),
    extraFiles: incidentPromotionExtras(),
    backlinks: incidentPromotionBacklinks(),
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  const createdPath = "sase_blog_v1_draft.md";
  const project = harness.contents[createdPath];
  assert.doesNotMatch(project, /BLOCKS:/);
  assert.doesNotMatch(project, /LINKED FROM:/);
  const notesIndex = project.indexOf("## Notes");
  assert.ok(notesIndex >= 0);
  assert.doesNotMatch(project.slice(notesIndex), /🪢|🧱|⛓️/);
  const children = projectLifecycleChildren(project);
  assert.match(children[0], /DEPENDS ON:.*\[\[done\/x#\^a\]\]/);
  assert.match(children[1], /LINKS:.*inspired by \[\[sase_blog#\^keep\]\]/);
  assert.match(project, /## Notes[\s\S]*- a leftover note/);
  assert.match(notices.at(-1), /Promoted “Finish full v1 draft of blog post!” · 0 tasks · 1 note/);
  assert.doesNotMatch(harness.contents["sase_blog.md"], /\^v1-draft/);
  assert.match(harness.contents["sase_blog.md"], /DEPENDS ON:.*\[\[sase_blog_v1_draft#\^prj\]\]/);
  assert.match(harness.contents["sase_blog.md"], /Mentions the draft \[\[sase_blog_v1_draft#\^prj\]\]/);
  assert.match(harness.contents["elsewhere.md"], /\[\[sase_blog_v1_draft#\^prj\]\]/);
});

test("promotion carries a same-note child LINKS target, MOVED after LINKS, and drops Sub-projects", async () => {
  notices.length = 0;
  const harness = createProjectForwardHarness({
    sourcePath: "sase_blog.md",
    sourceContent: incidentPromotionSource({
      extraChildren: [
        "\t- 🪢 **LINKS:** see [[#^child]]",
        "\t- 🧱 **MOVED:** [[#^old]] → [[other#^new]]",
        "\t- 🧩 **Sub-projects:** [[#^child]]",
        "\t- [ ] child req ^child",
      ],
    }),
    extraFiles: incidentPromotionExtras(),
    backlinks: incidentPromotionBacklinks(),
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  const project = harness.contents["sase_blog_v1_draft.md"];
  assert.doesNotMatch(project, /Sub-projects/);
  const children = projectLifecycleChildren(project);
  const links = children.filter((line) => /LINKS:/.test(line));
  const moved = children.filter((line) => /\*\*MOVED:\*\*/.test(line));
  assert.equal(links.length, 2);
  assert.match(links[0], /inspired by \[\[sase_blog#\^keep\]\]/);
  assert.match(links[1], /see \[\[#\^child\]\]/);
  assert.equal(moved.length, 1);
  assert.match(moved[0], /\*\*MOVED:\*\*/);
  const firstLinks = children.findIndex((line) => /LINKS:/.test(line));
  const movedAt = children.findIndex((line) => /\*\*MOVED:\*\*/.test(line));
  assert.ok(movedAt > firstLinks);
});

test("promotion keeps CRLF when carrying relation lines", async () => {
  notices.length = 0;
  const harness = createProjectForwardHarness({
    sourcePath: "sase_blog.md",
    sourceContent: incidentPromotionSource({ lineEnding: "\r\n" }),
    extraFiles: incidentPromotionExtras(),
    backlinks: incidentPromotionBacklinks(),
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.match(harness.contents["sase_blog.md"], /\r\n/);
  assert.doesNotMatch(harness.contents["sase_blog.md"], /\^v1-draft/);
});

test("promotion removes the source task when a courtesy write drops LINKED FROM", async () => {
  notices.length = 0;
  let liveContents = null;
  let sourceWrites = 0;
  const harness = createProjectForwardHarness({
    sourcePath: "sase_blog.md",
    sourceContent: incidentPromotionSource(),
    extraFiles: incidentPromotionExtras(),
    backlinks: incidentPromotionBacklinks(),
    process: async (file, fn) => {
      if (file.path === "sase_blog.md") {
        if (sourceWrites === 0) {
          liveContents["sase_blog.md"] = liveContents["sase_blog.md"]
            .split(/\r?\n/)
            .filter((line) => !/LINKED FROM/.test(line))
            .join("\n");
        }
        sourceWrites += 1;
      }
      const next = fn(liveContents[file.path]);
      liveContents[file.path] = next;
      return next;
    },
  });
  liveContents = harness.contents;
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(sourceWrites, 1);
  assert.doesNotMatch(harness.contents["sase_blog.md"], /\^v1-draft/);
});

test("promotion refuses when an authored source line changes during the gesture", async () => {
  notices.length = 0;
  let liveContents = null;
  const harness = createProjectForwardHarness({
    sourcePath: "sase_blog.md",
    sourceContent: incidentPromotionSource(),
    extraFiles: incidentPromotionExtras(),
    backlinks: incidentPromotionBacklinks(),
    process: async (file, fn) => {
      if (file.path === "sase_blog.md") {
        liveContents["sase_blog.md"] = liveContents["sase_blog.md"].replace(
          "a leftover note",
          "a changed note",
        );
      }
      const next = fn(liveContents[file.path]);
      liveContents[file.path] = next;
      return next;
    },
  });
  liveContents = harness.contents;
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.match(notices.at(-1), /source task changed and was not removed/);
  assert.match(harness.contents["sase_blog.md"], /\^v1-draft/);
  assert.match(harness.contents["sase_blog.md"], /a changed note/);
});

test("promotion then reversal restores DEPENDS ON and LINKS", async () => {
  notices.length = 0;
  const harness = createProjectForwardHarness({
    sourcePath: "sase_blog.md",
    sourceContent: incidentPromotionSource({ includeNote: false }),
    extraFiles: [
      { path: "done/x.md", content: "- [x] #task Wrote the introduction ^a\n" },
    ],
  });
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  const createdPath = "sase_blog_v1_draft.md";
  // The harness template has no type; a real Templater project note does.
  harness.contents[createdPath] = String(harness.contents[createdPath] || "").replace(
    /^---\n/,
    '---\ntype: "[[project]]"\n',
  );
  const projectContent = harness.contents[createdPath];
  const prjLine = projectContent.split(/\r?\n/).findIndex((line) => /\^prj/.test(line));
  const projectEditor = new TransactionEditor(projectContent, { line: prjLine < 0 ? 0 : prjLine, ch: 0 });
  const originalCache = harness.plugin.app.metadataCache.getFileCache;
  harness.plugin.app.metadataCache.getFileCache = (file) => {
    if (file && file.path === createdPath) {
      const parsed = parseFrontmatterFromContent(harness.contents[createdPath]) || {};
      return { frontmatter: { type: "[[project]]", ...parsed } };
    }
    return originalCache(file);
  };
  harness.plugin.getOpenMarkdownEditorForPath = (lookupPath) => {
    if (lookupPath === createdPath) return projectEditor;
    return null;
  };
  const projectView = {
    file: harness.fileByPath[createdPath],
    editor: projectEditor,
    save: async () => {
      harness.contents[createdPath] = projectEditor.getValue();
    },
  };
  assert.equal(await harness.plugin.createProjectNoteFromTask(projectEditor, projectView), true);
  const parent = harness.contents["sase_blog.md"];
  assert.doesNotMatch(parent, /BLOCKS:/);
  assert.doesNotMatch(parent, /LINKED FROM:/);
  const restored = parent.split(/\r?\n/);
  const taskLine = restored.findIndex((line) => /Finish full v1 draft of blog post!/.test(line));
  assert.ok(taskLine >= 0);
  const childLines = [];
  for (let index = taskLine + 1; index < restored.length; index += 1) {
    if (restored[index].trim() === "" || /^##\s/.test(restored[index]) || /^\S/.test(restored[index].replace(/^\t/, "x") && restored[index][0] !== "\t" && restored[index][0] !== " ")) {
      if (!/^\t/.test(restored[index]) && !/^  /.test(restored[index])) break;
    }
    if (!/^\t/.test(restored[index]) && !/^  /.test(restored[index])) break;
    childLines.push(restored[index]);
  }
  const direct = childLines.filter((line) => /^\t- /.test(line) || /^  - /.test(line));
  assert.match(direct[0], /DEPENDS ON:/);
  assert.match(direct[1], /LINKS:.*\^keep/);
});

// Task birth and close minutes (bob-cli-y6): the promotion samples one clock,
// so reqs seeded as tasks carry the witnessed `[created_at::]` beside the
// `created` the seed writes. Without ledger-tools they stay date-only.
test("promotion seeds reqs as tasks born at the gesture's minute", async () => {
  const { createTaskInstantsApi } = require("./ledger-tools-harness.cjs").helpers;
  const taskInstants = createTaskInstantsApi();
  const minute = "2026-09-30T19:15";
  const today = new Date(2026, 8, 30);
  const sourceContent = ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", "- [ ] #task Ship it ^ship", "\t- [ ] Design", "\t- [ ] #task Test [created::2026-09-01]"].join("\n");
  const promote = async (withLedger) => {
    notices.length = 0;
    const harness = createProjectForwardHarness({ sourcePath: "Areas/Work.md", sourceContent, today, backlinks: {} });
    if (withLedger) {
      harness.plugin.app.plugins.plugins["bob-ledger-tools"] = { api: { version: 3, taskInstants } };
    }
    harness.plugin.getWitnessClock = () => ({ date: "2026-09-30", minute });
    assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
    const created = harness.createdArgs[0];
    return harness.contents[`${created.basename}.md`].split("\n");
  };
  const born = await promote(true);
  const design = born.find((line) => line.includes("#task Design"));
  assert.equal(design, `- [ ] #task Design [created_at:: ${minute}] [created::2026-09-30]`);
  assert.deepEqual(taskInstants.resolve(design).created, { date: "2026-09-30", minute });
  assert.ok(born.includes("- [ ] #task Test [created::2026-09-01]"), "a child already a task keeps its birth");
  const legacy = await promote(false);
  assert.ok(legacy.includes("- [ ] #task Design [created::2026-09-30]"));
  assert.ok(!legacy.some((line) => line.includes("created_at")));
});

// Links follow every row that moves (bob-cli-18w.1.2). These tests read
// backlinks from the notes themselves, as Obsidian's metadata cache does.
const LINK_RE = /!?\[\[([^\]|#]*)#?([^\]|]*)(?:\|[^\]]*)?\]\]|!?\[[^\]]*\]\(([^)#\s]*)#?([^)\s]*)\)/g;

function linksIn(harness, notePath) {
  const { fileByPath, contents, plugin } = harness;
  return [...String(contents[notePath] || "").matchAll(LINK_RE)].map((match) => {
    const target = match[1] ?? match[3];
    const file = target === ""
      ? fileByPath[notePath]
      : fileByPath[`${target.replace(/\.md$/, "")}.md`] || plugin.app.metadataCache.getFirstLinkpathDest(target, notePath);
    const subpath = match[2] ?? match[4];
    return { original: match[0], link: subpath ? `${target}#${subpath}` : target, subpath, path: file ? file.path : null };
  });
}

function useLiveBacklinks(harness) {
  harness.plugin.app.metadataCache.getBacklinksForFile = (file) => {
    const data = new Map();
    for (const notePath of Object.keys(harness.contents)) {
      const links = linksIn(harness, notePath).filter((link) => link.path === file.path);
      if (links.length > 0) data.set(notePath, links.map(({ link, original }) => ({ link, original })));
    }
    return { data };
  };
  return harness;
}

// The one row each block link of `notePath` opens, without its indent. Obsidian
// ignores case, so two matching rows would make the link ambiguous.
function linkedRows(harness, notePath) {
  return linksIn(harness, notePath).filter((link) => link.subpath.startsWith("^")).map((link) => {
    const rows = String(harness.contents[link.path] || "").split(/\r?\n/)
      .filter((line) => line.toLowerCase().endsWith(` ${link.subpath.toLowerCase()}`));
    assert.equal(rows.length, 1, `${link.original} in ${notePath} opens ${rows.length} rows`);
    return rows[0].trim();
  });
}

async function reverseProject(harness, projectPath) {
  const { plugin, contents, fileByPath } = harness;
  const editor = new TransactionEditor(contents[projectPath], {
    line: contents[projectPath].split("\n").findIndex((line) => line.endsWith(" ^prj")),
    ch: 0,
  });
  const cacheOf = plugin.app.metadataCache.getFileCache;
  plugin.app.metadataCache.getFileCache = (file) => file && file.path === projectPath
    ? { frontmatter: { type: "[[project]]", ...parseFrontmatterFromContent(contents[projectPath]) } }
    : cacheOf(file);
  const view = { file: fileByPath[projectPath], editor, save: async () => { contents[projectPath] = editor.getValue(); } };
  assert.equal(await plugin.createProjectNoteFromTask(editor, view), true, notices.at(-1));
}

function area(...rows) {
  return ["---", 'type: "[[area]]"', "---", "", "## Tasks", "", ...rows].join("\n");
}

const PROJECT_TEMPLATE = [
  "---", 'parent: "[[Work]]"', 'type: "[[project]]"', "status: wip", "created: 2026-09-01T09:00:00-04:00", "---", "",
  "- [ ] #task #prj (REPLACE WITH PROJECT COMPLETION CRITERIA) #hide ^prj", "", "## Tasks", "", "- [ ] #task (REPLACE WITH TASK DESCRIPTION)",
].join("\n");

test("promotion points links at every row that moved, wherever they are", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const past = promotionDailyPath(new Date(2026, 8, 29));
  const harness = useLiveBacklinks(createProjectForwardHarness({
    today,
    sourceContent: area(
      "- [ ] #task Ship it after [[#^stay]] ^ship",
      "\t- [ ] Design, then [[#^qa]] ^design",
      "\t\t- Sketch for [[Areas/Work#^ship|the launch]] ^sketch",
      "\t- **QA**",
      "\t\t- Try [[#^stay]] and `[[#^qa]]` ^qa",
      "- [ ] #task Later, see [[#^qa]] and [[#^ship]] ^stay",
    ),
    extraFiles: [
      { path: "Refs/notes.md", content: "[[Work#^design]] ![[Work#^sketch|s]] [qa](Areas/Work.md#^qa) [[Work#^stay]] [[Work]]" },
      { path: past, content: "## Pomodoros\n\n- [x] (**0900-0930**)\n  - [[Areas/Work#^design]]\n  - [[Areas/Work#^ship]]" },
    ],
  }));
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  const project = harness.contents["Work_ship.md"].split("\n");
  const row = (id) => project.find((line) => line.endsWith(` ^${id}`)).trim();
  const stay = harness.contents["Areas/Work.md"].split("\n").at(-1);
  assert.deepEqual(linkedRows(harness, "Refs/notes.md"), [row("design"), row("sketch"), row("qa"), stay]);
  assert.deepEqual(linkedRows(harness, past), [row("design"), row("prj")]);
  assert.deepEqual(linkedRows(harness, "Areas/Work.md"), [row("qa"), row("prj")]);
  assert.match(row("prj"), /Ship it after \[\[Areas\/Work#\^stay\]\]/);
  assert.match(row("design"), /\[\[#\^qa\]\]/);
  assert.match(row("sketch"), /\[\[Work_ship#\^prj\|the launch\]\]/);
  assert.match(row("qa"), /\[\[Areas\/Work#\^stay\]\] and `\[\[#\^qa\]\]`/);
  assert.match(harness.contents["Refs/notes.md"], / \[\[Work\]\]$/, "a plain note link stays");
});

test("promotion repairs nested links when the task itself has no ID", async () => {
  notices.length = 0;
  const harness = useLiveBacklinks(createProjectForwardHarness({
    sourceContent: area("- [ ] #task Ship it", "\t- [ ] Design ^design"),
    extraFiles: [{ path: "notes.md", content: "[[Work#^design]]" }],
  }));
  harness.plugin.promptForProjectName = async () => "ship";
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(harness.createdArgs.length, 1, notices.at(-1));
  assert.match(linkedRows(harness, "notes.md")[0], /Design .*\^design$/);
  assert.notEqual(linksIn(harness, "notes.md")[0].path, "Areas/Work.md");
});

test("promotion renames a nested ID the project note already uses, and says so", async () => {
  notices.length = 0;
  const harness = useLiveBacklinks(createProjectForwardHarness({
    sourceContent: area("- [ ] #task Ship it ^ship", "\t- [ ] Old plan ^PRJ", "\t- [ ] Next one ^prj-1"),
    extraFiles: [{ path: "notes.md", content: "[[Work#^PRJ]] [[Work#^prj-1]] [[Work#^ship]]" }],
  }));
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.match(linkedRows(harness, "notes.md").join("\n"), /Old plan .*\^PRJ-2\n.*Next one .*\^prj-1\n.*Ship it .*\^prj$/);
  assert.match(notices.at(-1), / · \^PRJ is now \^PRJ-2/);
});

test("promotion refuses a row whose ID is on another row, and writes nothing", async () => {
  notices.length = 0;
  const sourceContent = area("- [ ] #task Ship it ^ship", "\t- [ ] Design ^QA", "- [ ] #task Other ^qa");
  const harness = useLiveBacklinks(createProjectForwardHarness({ sourceContent }));
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), false);
  assert.equal(notices.at(-1), "Lines 8 and 9 end in ^QA and ^qa, the same ID to Obsidian — rename one first");
  assert.equal(harness.contents["Areas/Work.md"], sourceContent);
  assert.deepEqual(harness.createdArgs, []);
});

test("promotion then reversal brings every link back to its own row", async () => {
  notices.length = 0;
  const harness = useLiveBacklinks(createProjectForwardHarness({
    sourcePath: "Work.md",
    sourceContent: area(
      "- [ ] #task Later, see [[#^qa]] and [[#^ship]] ^stay",
      "- [ ] #task Ship it after [[#^stay]] ^ship",
      "\t- [ ] #task Design, then [[#^qa]] ^design",
      "\t- **QA**",
      "\t\t- Try [[#^stay]] and [[#^ship]] ^qa",
    ),
    cursorLine: 7,
    extraFiles: [{ path: "notes.md", content: "[[Work#^design]] ![[Work#^qa|q]] [s](Work.md#^ship) [[Work#^stay]]" }],
  }));
  harness.contents["_templates/new_project.md"] = PROJECT_TEMPLATE;
  const notesBefore = harness.contents["notes.md"];
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal((harness.contents["notes.md"].match(/Work_ship/g) || []).length, 3);
  linkedRows(harness, "notes.md");
  await reverseProject(harness, "Work_ship.md");
  assert.equal(harness.contents["Work_ship.md"], undefined, notices.at(-1));
  assert.equal(harness.contents["notes.md"], notesBefore);
  assert.match(linkedRows(harness, "notes.md").join("\n"), /Design.*\^design\n.*Try.*\^qa\n.*Ship it.*\^ship\n.*Later.*\^stay$/);
  assert.match(linkedRows(harness, "Work.md").join("\n"), /Try.*\^qa\n.*Ship it.*\^ship\n/);
  assert.doesNotMatch(harness.contents["Work.md"], /prj|Work_ship/);
});

test("reversal renames a nested ID the parent took meanwhile, and links follow it", async () => {
  notices.length = 0;
  const projectContent = PROJECT_TEMPLATE
    .replace("(REPLACE WITH PROJECT COMPLETION CRITERIA)", "Ship it")
    .replace("- [ ] #task (REPLACE WITH TASK DESCRIPTION)", "- [ ] #task Design for [[#^prj]] ^qa\n- [ ] #task Test [[#^qa]] ^ship");
  const harness = useLiveBacklinks(createProjectForwardHarness({
    sourcePath: "Work.md",
    sourceContent: area("- [ ] #task Mine, see [[Work_ship#^qa]] ^QA"),
    extraFiles: [
      { path: "Work_ship.md", content: projectContent },
      { path: "notes.md", content: "[[Work_ship#^qa]] [[Work_ship#^ship]] [[Work_ship#^prj]] [[Work#^QA]]" },
    ],
  }));
  await reverseProject(harness, "Work_ship.md");
  assert.equal(harness.contents["Work_ship.md"], undefined, notices.at(-1));
  assert.equal(harness.contents["notes.md"], "[[Work#^qa-1]] [[Work#^ship-1]] [[Work#^ship]] [[Work#^QA]]");
  assert.match(linkedRows(harness, "notes.md").join("\n"), /Design.*\n.*Test.*\n.*Ship it.*\n.*Mine/);
  assert.match(harness.contents["Work.md"], /Mine, see \[\[Work#\^qa-1\]\]/);
  assert.match(harness.contents["Work.md"], /Design for \[\[#\^ship\]\].*\^qa-1/);
  assert.match(harness.contents["Work.md"], /Test \[\[#\^qa-1\]\].*\^ship-1/);
  assert.match(notices.at(-1), / · \^qa is now \^qa-1 · \^ship is now \^ship-1/);
});

test("reversal refuses a project where two rows share an ID", async () => {
  notices.length = 0;
  const projectContent = PROJECT_TEMPLATE
    .replace("(REPLACE WITH PROJECT COMPLETION CRITERIA)", "Ship it")
    .replace("- [ ] #task (REPLACE WITH TASK DESCRIPTION)", "- [ ] #task One ^qa\n- [ ] #task Two ^qa");
  const parent = area("- [ ] #task Mine ^mine");
  const harness = createProjectForwardHarness({
    sourcePath: "Work.md",
    sourceContent: parent,
    extraFiles: [{ path: "Work_ship.md", content: projectContent }],
  });
  await assert.rejects(reverseProject(harness, "Work_ship.md"), /both end in \^qa/);
  assert.equal(harness.contents["Work.md"], parent);
  assert.equal(harness.contents["Work_ship.md"], projectContent);
});

test("a child planned today keeps its plan under its new name", async () => {
  notices.length = 0;
  const today = new Date(2026, 8, 30);
  const daily = promotionDailyPath(today);
  let folded = null;
  const harness = useLiveBacklinks(createProjectForwardHarness({
    today,
    sourceContent: area("- [ ] #task Ship it ^ship", "\t- [ ] Design ^prj", "\t- [ ] Test"),
    extraFiles: [{ path: daily, content: [
      "## Pomodoros", "", "- [x] (**0800-0830**)", "  - [[Areas/Work#^prj]]",
      "- [ ] (**0930-1000**)", "  - [[Areas/Work#^ship]]", "  - [[Areas/Work#^prj]]",
    ].join("\n") }],
    pickSuccessorOffers: async (model) => {
      folded = model.groups[0].folded;
      return { picks: model.groups[0].rows.filter((row) => row.selectable).map((row) => ({ key: row.key })) };
    },
  }));
  assert.equal(await harness.plugin.createProjectNoteFromTask(harness.editor, harness.view), true);
  assert.equal(folded.alreadyPlanned, 1);
  assert.equal(harness.contents[daily], [
    "## Pomodoros", "", "- [x] (**0800-0830**)", "  - [[Work_ship#^prj-1]]",
    "- [ ] (**0930-1000**)", "  - [[Work_ship#^test]]", "  - [[Work_ship#^prj-1]]",
  ].join("\n"));
  linkedRows(harness, daily);
});
