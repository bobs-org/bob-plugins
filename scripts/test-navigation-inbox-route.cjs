// Inbox routing core (route-core): classifier, destination filtering,
// preflight, route picker modal, routed move commit, the `route` walk
// outcome, and the nav api `inboxRoute` v1 namespace.
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  notices,
  NavigationHotkeysPlugin,
  helpers,
  TransactionEditor,
} = require("./navigation-hotkeys-harness.cjs");

const keyEvent = (key, modifiers = {}) => ({
  key,
  ctrlKey: false,
  altKey: false,
  metaKey: false,
  shiftKey: false,
  ...modifiers,
  preventDefault() {},
  stopPropagation() {},
});

// Parent values that all resolve to inbox.md, mirroring
// `frontmatterFieldPointsToFile` resolution.
const pointsToInbox = (frontmatter) => {
  const raw = frontmatter && frontmatter.parent;
  const values = Array.isArray(raw) ? raw : [raw];
  return values.some((value) => {
    const text = String(value || "").trim();
    const match = /^\[\[([^\]|#]+)/.exec(text);
    const target = (match ? match[1] : text).trim().replace(/\.md$/, "");
    return target === "inbox";
  });
};

const INBOX_FILE = { path: "inbox.md", basename: "inbox", extension: "md" };

test("inbox classifier covers the inbox contract", () => {
  assert.equal(
    helpers.classifyInboxNote({ path: "inbox.md", frontmatter: null }, INBOX_FILE, pointsToInbox),
    true,
  );
  assert.equal(
    helpers.classifyInboxNote(
      { path: "mac_inbox.md", frontmatter: { type: "[[area]]", parent: "[[inbox]]" } },
      INBOX_FILE,
      pointsToInbox,
    ),
    true,
  );
  // A project filed under an inbox is not an inbox note.
  assert.equal(
    helpers.classifyInboxNote(
      {
        path: "ship.md",
        frontmatter: { type: "[[project]]", status: "wip", parent: "[[mac_inbox]]" },
      },
      INBOX_FILE,
      () => true,
    ),
    false,
  );
  // An area with another parent is not an inbox note.
  assert.equal(
    helpers.classifyInboxNote(
      { path: "health.md", frontmatter: { type: "[[area]]", parent: "[[life]]" } },
      INBOX_FILE,
      pointsToInbox,
    ),
    false,
  );
  // Missing inbox.md means nothing else can be an inbox note.
  assert.equal(
    helpers.classifyInboxNote(
      { path: "mac_inbox.md", frontmatter: { type: "[[area]]", parent: "[[inbox]]" } },
      null,
      pointsToInbox,
    ),
    false,
  );
  // The parent resolves whether written as a path or an alias link.
  for (const parent of ["inbox", "inbox.md", "[[inbox]]", "[[inbox|Inbox]]", "[[inbox.md]]"]) {
    assert.equal(
      helpers.classifyInboxNote(
        { path: "gkeep_inbox.md", frontmatter: { type: "[[area]]", parent } },
        INBOX_FILE,
        pointsToInbox,
      ),
      true,
      `parent form: ${parent}`,
    );
  }
  assert.equal(
    helpers.classifyInboxNote({ path: "", frontmatter: null }, INBOX_FILE, pointsToInbox),
    false,
  );
  assert.equal(helpers.classifyInboxNote(null, INBOX_FILE, pointsToInbox), false);
});

function inboxVault() {
  const store = new Map(
    Object.entries({
      "inbox.md": ["---", 'type: "[[area]]"', "---", ""].join("\n"),
      "mac_inbox.md": [
        "---",
        'type: "[[area]]"',
        "parent: [[inbox]]",
        "---",
        "",
        "- [ ] #task Triage me ^abc",
        "  - child kept",
        "- [ ] #task Second ^second",
      ].join("\n"),
      "gkeep_inbox.md": ["---", 'type: "[[area]]"', "parent: [[inbox]]", "---", ""].join("\n"),
      "Health.md": ["---", 'type: "[[area]]"', "---", "", "## Tasks", ""].join("\n"),
      "Ship.md": ["---", 'type: "[[project]]"', "status: wip", "---", "", "## Tasks", ""].join("\n"),
    }),
  );
  const frontmatterByPath = {
    "inbox.md": { type: "[[area]]" },
    "mac_inbox.md": { type: "[[area]]", parent: "[[inbox]]" },
    "gkeep_inbox.md": { type: "[[area]]", parent: "[[inbox]]" },
    "Health.md": { type: "[[area]]" },
    "Ship.md": { type: "[[project]]", status: "wip" },
  };
  const fileFor = (path) => ({
    path,
    basename: path.replace(/\.md$/, "").split("/").pop(),
    extension: "md",
  });
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    metadataCache: {
      getFileCache: (file) => ({ frontmatter: frontmatterByPath[file.path] || null }),
      getFirstLinkpathDest: (linkpath) => {
        const want = String(linkpath || "").replace(/\.md$/, "");
        return (
          Array.from(store.keys())
            .map(fileFor)
            .find(
              (file) =>
                file.path.replace(/\.md$/, "") === want || file.basename === want,
            ) || null
        );
      },
    },
    vault: {
      getMarkdownFiles: () => Array.from(store.keys()).map(fileFor),
      cachedRead: async (file) => store.get(file.path),
      process: async (file, fn) => {
        const before = store.get(file.path);
        store.set(file.path, fn(before));
      },
    },
  };
  return { plugin, store, fileFor };
}

test("isInboxNotePath matches the inbox contract through the vault", () => {
  const { plugin } = inboxVault();
  assert.equal(plugin.isInboxNotePath("inbox.md"), true);
  assert.equal(plugin.isInboxNotePath("mac_inbox.md"), true);
  assert.equal(plugin.isInboxNotePath("gkeep_inbox.md"), true);
  assert.equal(plugin.isInboxNotePath("Health.md"), false);
  assert.equal(plugin.isInboxNotePath("Ship.md"), false);
  assert.equal(plugin.isInboxNotePath("missing.md"), false);
  assert.equal(plugin.isInboxNotePath(""), false);
});

test("isInboxNotePath is false without an inbox note and never throws", () => {
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    metadataCache: { getFileCache: () => null },
    vault: {
      getMarkdownFiles: () => [{ path: "Health.md", basename: "Health", extension: "md" }],
    },
  };
  assert.equal(plugin.isInboxNotePath("Health.md"), false);
  const broken = new NavigationHotkeysPlugin();
  broken.app = null;
  assert.equal(broken.isInboxNotePath("mac_inbox.md"), false);
});

test("isInboxNotePath looks notes up directly and answers as the scan does", () => {
  const scan = inboxVault().plugin;
  const { plugin, store, fileFor } = inboxVault();
  plugin.app.vault.getMarkdownFiles = () => assert.fail("the inbox check must not scan the vault");
  const lookups = [];
  plugin.app.vault.getAbstractFileByPath = (path) => {
    lookups.push(path);
    if (path === "folder.md") return { path, children: [] };
    if (path === "photo.png") return { path, extension: "png" };
    return store.has(path) ? fileFor(path) : null;
  };
  const answers = {
    "inbox.md": true,
    "mac_inbox.md": true,
    "gkeep_inbox.md": true,
    " mac_inbox.md ": true,
    "./mac_inbox.md": true,
    ".//mac_inbox.md": true,
    ".\\mac_inbox.md": true,
    "./inbox.md": true,
    "/mac_inbox.md": false,
    "MAC_INBOX.md": false,
    "mac_inbox": false,
    "Health.md": false,
    "Ship.md": false,
    "missing.md": false,
    "folder.md": false,
    "photo.png": false,
    "": false,
  };
  for (const [path, expected] of Object.entries(answers)) {
    assert.equal(plugin.isInboxNotePath(path), expected, `lookup: ${JSON.stringify(path)}`);
    assert.equal(scan.isInboxNotePath(path), expected, `scan: ${JSON.stringify(path)}`);
  }
  assert.equal(plugin.isInboxNotePath(null), false);
  lookups.length = 0;
  plugin.isInboxNotePath("mac_inbox.md");
  assert.deepEqual(lookups, ["inbox.md", "mac_inbox.md"], "one lookup per note");
  store.delete("inbox.md");
  assert.equal(plugin.isInboxNotePath("mac_inbox.md"), false, "no inbox note, no children");
});

test("route destinations drop every inbox note, the source, and templates", () => {
  const area = (path) => ({
    file: { path, basename: path.replace(/\.md$/, ""), extension: "md" },
    noteInfo: { kind: "area" },
  });
  const entries = [
    area("Health.md"),
    area("inbox.md"),
    area("mac_inbox.md"),
    area("mac_inbox.md").file && { file: { path: "Ship.md", basename: "Ship", extension: "md" }, noteInfo: { kind: "project", statusKey: "wip" } },
    { file: { path: "_templates/new_note.md", basename: "new_note", extension: "md" }, noteInfo: { kind: "area" } },
    area("mac_inbox.md"),
  ];
  const filtered = helpers.filterInboxRouteDestinations(
    [entries[0], entries[1], entries[3], entries[4], area("mac_inbox.md")],
    (path) => path !== "Health.md" && path !== "Ship.md",
    "mac_inbox.md",
  );
  assert.deepEqual(
    filtered.map((entry) => entry.file.path),
    ["Health.md", "Ship.md"],
  );
  assert.equal(
    helpers.filterInboxRouteDestinations(null, null, null).length,
    0,
  );
});

test("inbox-route destinations omit vault-sync conflict copies", () => {
  const conflictPath = "_conflicts/Wip.kellys-mbp-2026-10-23T224729-0400.md";
  const files = [
    { path: "Health.md", basename: "Health" },
    { path: "Ship.md", basename: "Ship" },
    { path: conflictPath, basename: "Wip.kellys-mbp-2026-10-23T224729-0400" },
  ];
  const info = new Map([
    ["Health.md", helpers.getChildNoteInfo({ type: "[[area]]" })],
    ["Ship.md", helpers.getChildNoteInfo({ type: "[[project]]", status: "wip" })],
    [conflictPath, helpers.getChildNoteInfo({ type: "[[project]]", status: "wip" })],
  ]);
  const destinations = helpers.filterInboxRouteDestinations(
    helpers.collectTaskMoveDestinations(
      files,
      "mac_inbox.md",
      (file) => info.get(file.path),
    ),
    (path) => path === "inbox.md" || path === "mac_inbox.md",
    "mac_inbox.md",
  );
  assert.deepEqual(
    destinations.map((entry) => entry.file.path),
    ["Health.md", "Ship.md"],
  );
});

const AREA_DEST = ["---", 'type: "[[area]]"', "---", "", "## Tasks", ""].join("\n");
const OPEN_PROJECT_DEST = ["---", 'type: "[[project]]"', "status: wip", "---", "", "## Tasks", ""].join("\n");
const CLOSED_PROJECT_DEST = ["---", 'type: "[[project]]"', "status: done", "---", "", "## Tasks", ""].join("\n");
const TASKLESS_PROJECT_DEST = ["---", 'type: "[[project]]"', "status: wip", "---", "", "## Notes", ""].join("\n");

function routeSource(extra = []) {
  return [
    "- [ ] #task Triage me ^abc",
    "  - child kept",
    "- [ ] #task Second ^second",
    ...extra,
  ].join("\n");
}

function routeTargets(content, line = 0, additional = 0) {
  const discovery = helpers.discoverMovableObsidianTaskTargets(content, line, additional);
  assert.equal(discovery.valid, true);
  return discovery.targets;
}

test("route preflight accepts a live area destination", () => {
  const source = routeSource();
  const check = helpers.preflightInboxRoute({
    sourcePath: "mac_inbox.md",
    sourceContent: source,
    destinationPath: "Health.md",
    destinationContent: AREA_DEST,
    targets: routeTargets(source),
    reservedBlockIds: [],
  });
  assert.deepEqual(check, { ok: true, reason: null });
});

test("route preflight refuses stale and colliding destinations", () => {
  const source = routeSource();
  const base = {
    sourcePath: "mac_inbox.md",
    sourceContent: source,
    targets: routeTargets(source),
    reservedBlockIds: [],
  };
  const closed = helpers.preflightInboxRoute({
    ...base,
    destinationPath: "Done.md",
    destinationContent: CLOSED_PROJECT_DEST,
  });
  assert.equal(closed.ok, false);
  assert.match(closed.reason, /project \^prj is closed; reopen the project first/);

  const taskless = helpers.preflightInboxRoute({
    ...base,
    destinationPath: "Ship.md",
    destinationContent: TASKLESS_PROJECT_DEST,
  });
  assert.equal(taskless.ok, false);
  assert.match(taskless.reason, /## Tasks/);

  const colliding = helpers.preflightInboxRoute({
    ...base,
    destinationPath: "Health.md",
    destinationContent: `${AREA_DEST}\n- [ ] #task Other ^abc\n`,
  });
  assert.equal(colliding.ok, false);
  assert.match(colliding.reason, /already contains block ID: abc/);

  // A block ID the pending action is about to assign counts too.
  const reserved = helpers.preflightInboxRoute({
    ...base,
    destinationPath: "Health.md",
    destinationContent: `${AREA_DEST}\n- [ ] #task Other ^fresh\n`,
    reservedBlockIds: ["fresh"],
  });
  assert.equal(reserved.ok, false);
  assert.match(reserved.reason, /already contains block ID: fresh/);

  const reservedSet = helpers.preflightInboxRoute({
    ...base,
    destinationPath: "Health.md",
    destinationContent: AREA_DEST,
    reservedBlockIds: new Set(["fresh"]),
  });
  assert.deepEqual(reservedSet, { ok: true, reason: null });
});

function routePickerDestinations() {
  const entry = (path, kind) => ({
    file: { path, basename: path.replace(/\.md$/, ""), extension: "md" },
    noteInfo: { kind, decorated: false, icon: "file-text" },
  });
  return [entry("Health.md", "area"), entry("Ship.md", "project")];
}

function openRoutePicker(overrides = {}) {
  const plugin = new NavigationHotkeysPlugin();
  const picker = new helpers.InboxRoutePickerModal({}, plugin, {
    destinations: routePickerDestinations(),
    inboxName: "mac_inbox",
    taskText: "Triage me",
    count: 1,
    actionLabel: "set P2",
    preflight: async () => ({ ok: true, reason: null }),
    ...overrides,
  });
  picker.open();
  return { plugin, picker };
}

test("route picker resolves move, stay, cancel, and close exactly once", async () => {
  {
    const { picker } = openRoutePicker();
    assert.equal(picker.titleEl.textContent, "Route out of mac_inbox");
    assert.equal(picker.subtitleEl.textContent, "Triage me · then set P2");
    assert.equal(picker.inputEl.getAttribute("placeholder"), "Where does this go? Filter areas and open projects");
    picker.handleKeydown(keyEvent("Enter"));
    const outcome = await picker.waitForRoute();
    assert.equal(outcome.kind, "move");
    assert.equal(outcome.file.path, "Health.md");
    assert.equal(picker.isOpen, false);
  }
  {
    const counted = openRoutePicker({ taskText: "ignored", count: 3, actionLabel: { label: "link to today" } });
    assert.equal(counted.picker.subtitleEl.textContent, "3 tasks · then link to today");
    counted.picker.handleKeydown(keyEvent("Enter", { shiftKey: true }));
    assert.deepEqual(await counted.picker.waitForRoute(), { kind: "stay" });
  }
  {
    const { picker } = openRoutePicker();
    const promise = picker.waitForRoute();
    picker.close();
    assert.deepEqual(await promise, { kind: "cancel" });
  }
  {
    // Esc in the stub closes the modal, which resolves cancel.
    const { picker } = openRoutePicker();
    const promise = picker.waitForRoute();
    picker.dispatchKey(keyEvent("Escape"));
    assert.deepEqual(await promise, { kind: "cancel" });
  }
  {
    // Ctrl+[ backs out like Esc.
    const { picker } = openRoutePicker();
    const promise = picker.waitForRoute();
    picker.handleKeydown(keyEvent("[", { ctrlKey: true }));
    assert.deepEqual(await promise, { kind: "cancel" });
  }
  {
    // Settling twice keeps the first resolution.
    const { picker } = openRoutePicker();
    const promise = picker.waitForRoute();
    picker.handleKeydown(keyEvent("Enter"));
    assert.equal((await promise).kind, "move");
    picker.chooseRouteStay();
    picker.close();
    assert.equal((await promise).kind, "move");
  }
});

test("route picker footer names the move, the hatch, and the way back", () => {
  const { picker } = openRoutePicker();
  const text = picker.footerEl.children
    .map((group) => group.children.map((child) => child.textContent).join(""))
    .join(" · ");
  assert.match(text, /move & set P2/);
  assert.match(text, /keep in inbox/);
  assert.match(text, /back/);
  const cancelling = openRoutePicker({ cancelLabel: "cancel" });
  const cancelText = cancelling.picker.footerEl.children
    .map((group) => group.children.map((child) => child.textContent).join(""))
    .join(" · ");
  assert.match(cancelText, /cancel/);
});

test("route picker preflight refusal keeps the picker open with a notice", async () => {
  notices.length = 0;
  let attempt = 0;
  const { picker } = openRoutePicker({
    preflight: async () => {
      attempt += 1;
      return attempt === 1
        ? { ok: false, reason: "Destination project is no longer open" }
        : { ok: true, reason: null };
    },
  });
  const before = notices.length;
  picker.handleKeydown(keyEvent("Enter"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(notices.length, before + 1);
  assert.match(notices[notices.length - 1], /no longer open/);
  assert.equal(picker.isOpen, true);
  picker.handleKeydown(keyEvent("Enter"));
  const outcome = await picker.waitForRoute();
  assert.equal(outcome.kind, "move");
});

test("route picker honors the shared move-picker guard", async () => {
  const { plugin } = inboxVault();
  plugin.activeTaskMoveDestinationPicker = { pickerOpen: true };
  const editor = new TransactionEditor(
    ["- [ ] #task Triage me ^abc"].join("\n"),
    { line: 0, ch: 0 },
  );
  const outcome = await plugin.promptInboxRoute({
    editor,
    sourcePath: "mac_inbox.md",
    startLine: 0,
    actionLabel: "set P2",
  });
  assert.deepEqual(outcome, { kind: "cancel" });
  // A stale registration fails open instead of swallowing the route.
  plugin.activeTaskMoveDestinationPicker = { pickerOpen: false, close() {} };
  const pending = plugin.promptInboxRoute({
    editor,
    sourcePath: "mac_inbox.md",
    startLine: 0,
    actionLabel: "set P2",
  });
  const picker = plugin.activeTaskMoveDestinationPicker;
  assert.ok(picker instanceof helpers.InboxRoutePickerModal);
  picker.handleKeydown(keyEvent("Enter", { shiftKey: true }));
  assert.deepEqual(await pending, { kind: "stay" });

  plugin.activeTaskMoveDestinationPicker = null;
  plugin.taskMoveDestinationPickerOpening = true;
  assert.deepEqual(
    await plugin.promptInboxRoute({
      editor,
      sourcePath: "mac_inbox.md",
      startLine: 0,
      actionLabel: "set P2",
    }),
    { kind: "cancel" },
  );
});

function promptedRoute(overrides = {}) {
  const { plugin, store } = inboxVault();
  const editor = new TransactionEditor(store.get("mac_inbox.md"), { line: 5, ch: 0 });
  plugin.getOpenMarkdownEditorForPath = (path) =>
    path === "mac_inbox.md" ? editor : undefined;
  const suspend = {
    hidden: 0,
    restored: 0,
    hide() { this.hidden += 1; },
    restore() { this.restored += 1; },
  };
  const pending = plugin.promptInboxRoute({
    editor,
    sourcePath: "mac_inbox.md",
    startLine: 5,
    actionLabel: "set P2",
    suspend,
    ...overrides,
  });
  const picker = plugin.activeTaskMoveDestinationPicker;
  return { plugin, store, editor, suspend, pending, picker };
}

test("promptInboxRoute moves, stays, and cancels with suspend pairing", async () => {
  {
    const { suspend, pending, picker } = promptedRoute();
    assert.ok(picker instanceof helpers.InboxRoutePickerModal);
    assert.equal(suspend.hidden, 1);
    picker.handleKeydown(keyEvent("Enter"));
    const outcome = await pending;
    assert.equal(outcome.kind, "move");
    assert.equal(outcome.path, "Health.md");
    assert.equal(outcome.name, "Health");
    assert.equal(suspend.restored, 1);
  }
  {
    const { suspend, pending, picker } = promptedRoute();
    picker.handleKeydown(keyEvent("Enter", { shiftKey: true }));
    assert.deepEqual(await pending, { kind: "stay" });
    assert.equal(suspend.restored, 1);
  }
  {
    const { suspend, pending, picker } = promptedRoute();
    picker.close();
    assert.deepEqual(await pending, { kind: "cancel" });
    assert.equal(suspend.restored, 1);
  }
  {
    // Off-inbox sources never prompt.
    const { plugin } = inboxVault();
    const editor = new TransactionEditor("- [ ] #task Plain ^x", { line: 0, ch: 0 });
    assert.deepEqual(
      await plugin.promptInboxRoute({ editor, sourcePath: "Health.md", startLine: 0 }),
      { kind: "cancel" },
    );
    assert.deepEqual(
      await plugin.promptInboxRoute({ editor: null, sourcePath: "mac_inbox.md", startLine: 0 }),
      { kind: "cancel" },
    );
  }
});

function routedCommitFixture() {
  const sourceContent = [
    "---",
    'type: "[[area]]"',
    "parent: [[inbox]]",
    "---",
    "",
    "- [ ] #task Triage me ^abc",
    "  - child kept",
    "- [ ] #task Second ^second",
  ].join("\n");
  const store = new Map(
    Object.entries({
      "inbox.md": ["---", 'type: "[[area]]"', "---", ""].join("\n"),
      "mac_inbox.md": sourceContent,
      "Health.md": ["---", 'type: "[[area]]"', "---", "", "## Tasks", ""].join("\n"),
      "Daily/2026-10-06.md": ["- See [[mac_inbox#^abc]] for triage", ""].join("\n"),
    }),
  );
  const fileFor = (path) => ({
    path,
    basename: path.split("/").pop().replace(/\.md$/, ""),
    extension: "md",
  });
  const editor = new TransactionEditor(sourceContent, { line: 5, ch: 0 });
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    metadataCache: {
      getFileCache: (file) =>
        file.path === "mac_inbox.md"
          ? { frontmatter: { type: "[[area]]", parent: "[[inbox]]" } }
          : file.path === "Health.md"
            ? { frontmatter: { type: "[[area]]" } }
            : null,
      getFirstLinkpathDest: (linkpath) => {
        const want = String(linkpath || "").replace(/\.md$/, "");
        return (
          Array.from(store.keys())
            .map(fileFor)
            .find(
              (file) =>
                file.path.replace(/\.md$/, "") === want || file.basename === want,
            ) || null
        );
      },
    },
    vault: {
      getMarkdownFiles: () => Array.from(store.keys()).map(fileFor),
      cachedRead: async (file) => store.get(file.path),
      process: async (file, fn) => {
        store.set(file.path, fn(store.get(file.path)));
      },
    },
  };
  const sourceFile = fileFor("mac_inbox.md");
  plugin.getActiveMarkdownView = () => ({ editor, file: sourceFile });
  plugin.getOpenMarkdownEditorForPath = (path) =>
    path === "mac_inbox.md" ? editor : undefined;
  const opened = [];
  plugin.openMarkdownFileWithLeafReuse = async (file) => {
    opened.push(file.path);
    return true;
  };
  return { plugin, store, editor, opened, sourceContent };
}

function replaceSourceLine(editor, line, next) {
  const current = editor.getLine(line);
  editor.replaceRange(next, { line, ch: 0 }, { line, ch: current.length });
}

function attachRouteSettle(plugin, seen) {
  const settleContents = (contents) => {
    const lines = String(contents || "").split(/\r?\n/);
    if (lines.includes("<!-- task-settled -->")) {
      const lineMap = {};
      lines.forEach((_, index) => { lineMap[index] = index; });
      return { contents: lines.join("\n"), changed: false, lineMap, warnings: [] };
    }
    const frontmatterEnd = lines[0] === "---" ? lines.indexOf("---", 1) : -1;
    const insertAt = frontmatterEnd >= 0 ? frontmatterEnd + 1 : 0;
    const output = lines.slice();
    output.splice(insertAt, 0, "<!-- task-settled -->");
    const lineMap = {};
    lines.forEach((_, index) => {
      lineMap[index] = index < insertAt ? index : index + 1;
    });
    return { contents: output.join("\n"), changed: true, lineMap, warnings: [] };
  };
  plugin.app.plugins = { plugins: {
    "bob-ledger-tools": { api: { taskSettle: {
      version: 1,
      settleNote(request) {
        seen.push({ path: request.path, contents: request.contents });
        return settleContents(request.contents);
      },
      applyToEditor(editor, _path, options) {
        const live = String(editor.getValue() || "");
        if (live !== String(options.expected)) {
          return { applied: false, contents: live, reason: "preimage" };
        }
        const result = settleContents(options.contents);
        const last = Math.max(0, live.split(/\r?\n/).length - 1);
        editor.transaction({ changes: [{
          from: { line: 0, ch: 0 },
          to: { line: last, ch: String(live.split(/\r?\n/)[last] || "").length },
          text: result.contents,
        }] });
        return {
          applied: true,
          changed: result.contents !== live,
          contents: result.contents,
          lineMap: result.lineMap,
          cursor: null,
          jumpTarget: null,
          reason: null,
          warnings: [],
          provider: "v1",
        };
      },
      flushPending() { return []; },
    } } },
  } };
}

test("commitInboxRoute moves the verified task with its children", async () => {
  const { plugin, store, editor, opened, sourceContent } = routedCommitFixture();
  const discovery = helpers.discoverMovableObsidianTaskTargets(sourceContent, 5, 0);
  const expected = helpers.captureInboxRouteExpected(discovery.targets);
  // The gated action writes first, in place, in the inbox note.
  replaceSourceLine(editor, 5, "- [ ] #task Triage me [p::2] ^abc");
  const result = await plugin.commitInboxRoute({
    editor,
    sourcePath: "mac_inbox.md",
    startLine: 5,
    expected,
    destinationPath: "Health.md",
  });
  assert.equal(result.ok, true);
  assert.equal(result.count, 1);
  assert.equal(result.destinationName, "Health");
  assert.equal(result.destinationPath, "Health.md");
  assert.equal(result.notice, "Moved to Health");
  assert.deepEqual(result.handledRefs, [
    { path: "mac_inbox.md", line: 5, raw: "- [ ] #task Triage me ^abc" },
  ]);
  const health = store.get("Health.md");
  assert.match(health, /Triage me \[p::2\]/);
  assert.match(health, /\^abc/);
  assert.match(health, /child kept/);
  // The source write lands in the open editor (Obsidian syncs the file).
  const source = editor.getValue();
  assert.ok(!source.includes("Triage me"));
  assert.match(source, /Second/);
  // The cursor stays in the inbox note on the line the move leaves it on.
  assert.equal(editor.getCursor().line, 5);
  assert.equal(editor.getLine(5), "- [ ] #task Second ^second");
  // An external Task Link follows the task to its new home.
  assert.match(store.get("Daily/2026-10-06.md"), /\[\[Health#\^abc\]\]/);
  // A routed move never opens the destination.
  assert.deepEqual(opened, []);
});

test("api.inboxRoute.commit names the routed task's line in its new note", async () => {
  const { plugin, store, editor, sourceContent } = routedCommitFixture();
  const discovery = helpers.discoverMovableObsidianTaskTargets(sourceContent, 5, 0);
  const committed = await helpers.createDependencyNavApi(plugin).inboxRoute.commit({
    editor,
    path: "mac_inbox.md",
    line: 5,
    expected: helpers.captureInboxRouteExpected(discovery.targets),
    destinationPath: "Health.md",
  });
  assert.equal(committed.ok, true);
  const { path, line, blockId, text } = committed.destinationAnchor;
  assert.equal(path, "Health.md");
  assert.equal(blockId, "abc");
  assert.equal(store.get("Health.md").split("\n")[line - 1], text, "`line` is one-based");
  assert.match(text, /\^abc$/);
});

test("commitInboxRoute carries a reading reference and names its residence", async () => {
  const { plugin, store, editor } = routedCommitFixture();
  const readingTask =
    "- [ ] #task #ref [[ref/papers/paper|Paper]] [created::2026-12-01] ^ref-paper";
  replaceSourceLine(editor, 5, readingTask);
  store.set("ref/papers/paper.md", [
    "---",
    "title: Paper",
    'parent: "[[mac_inbox]]"',
    "---",
    "# Paper",
    "",
    "![[mac_inbox#^ref-paper]]",
    "",
  ].join("\n"));
  const liveSource = editor.getValue();
  const discovery = helpers.discoverMovableObsidianTaskTargets(liveSource, 5, 0);
  const expected = helpers.captureInboxRouteExpected(discovery.targets);
  const result = await plugin.commitInboxRoute({
    editor,
    sourcePath: "mac_inbox.md",
    startLine: 5,
    expected,
    destinationPath: "Health.md",
  });
  assert.equal(result.ok, true, result.reason);
  assert.equal(result.notice, "Moved to Health · 📖 Paper now lives under Health");
  assert.ok(store.get("ref/papers/paper.md").includes('parent: "[[Health]]"'));
  assert.ok(store.get("ref/papers/paper.md").includes("![[Health#^ref-paper]]"));
});

test("commitInboxRoute settles the complete routed batch before its guarded writes", async () => {
  const { plugin, store, editor, sourceContent } = routedCommitFixture();
  const seen = [];
  attachRouteSettle(plugin, seen);
  const discovery = helpers.discoverMovableObsidianTaskTargets(sourceContent, 5, 0);
  const expected = helpers.captureInboxRouteExpected(discovery.targets);
  replaceSourceLine(editor, 5, "- [ ] #task Triage me [p::2] ^abc");
  const result = await plugin.commitInboxRoute({
    editor,
    sourcePath: "mac_inbox.md",
    startLine: 5,
    expected,
    destinationPath: "Health.md",
  });
  assert.equal(result.ok, true, result.reason);
  assert.deepEqual(seen.map((entry) => entry.path).sort(), [
    "Daily/2026-10-06.md",
    "Health.md",
    "mac_inbox.md",
  ]);
  const stagedDestination = seen.find((entry) => entry.path === "Health.md");
  assert.match(stagedDestination.contents, /Triage me \[p::2\]/);
  assert.match(stagedDestination.contents, /\^abc/);
  assert.match(store.get("Health.md"), /<!-- task-settled -->/);
  assert.match(store.get("Health.md"), /Triage me \[p::2\]/);
  assert.equal(result.destinationAnchor.blockId, "abc");
  assert.equal(
    store.get("Health.md").split(/\r?\n/)[result.destinationAnchor.line - 1],
    result.destinationAnchor.text,
  );
  assert.match(editor.getValue(), /<!-- task-settled -->/);
  assert.doesNotMatch(editor.getValue(), /Triage me/);
  assert.match(store.get("Daily/2026-10-06.md"), /\[\[Health#\^abc\]\]/);
});

test("commitInboxRoute into a blocked project tags the moved task", async () => {
  const sourceContent = [
    "---",
    'type: "[[area]]"',
    "parent: [[inbox]]",
    "---",
    "",
    "- [ ] #task Triage me ^abc",
    "  - child kept",
    "- [ ] #task Second ^second",
  ].join("\n");
  const destContent = [
    "---",
    'type: "[[project]]"',
    "status: wip",
    "---",
    "- [?] #task #prj Waiting [scheduled::2099-12-31] #hide ^prj",
    "",
    "## Tasks",
    "",
  ].join("\n");
  const store = new Map(
    Object.entries({
      "inbox.md": ["---", 'type: "[[area]]"', "---", ""].join("\n"),
      "mac_inbox.md": sourceContent,
      "Blocked.md": destContent,
    }),
  );
  const fileFor = (path) => ({
    path,
    basename: path.split("/").pop().replace(/\.md$/, ""),
    extension: "md",
  });
  const editor = new TransactionEditor(sourceContent, { line: 5, ch: 0 });
  const plugin = new NavigationHotkeysPlugin();
  plugin.app = {
    metadataCache: {
      getFileCache: (file) =>
        file.path === "mac_inbox.md"
          ? { frontmatter: { type: "[[area]]", parent: "[[inbox]]" } }
          : file.path === "Blocked.md"
            ? { frontmatter: { type: "[[project]]", status: "wip" } }
            : null,
      getFirstLinkpathDest: (linkpath) => {
        const want = String(linkpath || "").replace(/\.md$/, "");
        return (
          Array.from(store.keys())
            .map(fileFor)
            .find(
              (file) =>
                file.path.replace(/\.md$/, "") === want || file.basename === want,
            ) || null
        );
      },
    },
    vault: {
      getMarkdownFiles: () => Array.from(store.keys()).map(fileFor),
      cachedRead: async (file) => store.get(file.path),
      process: async (file, fn) => {
        store.set(file.path, fn(store.get(file.path)));
      },
    },
  };
  const sourceFile = fileFor("mac_inbox.md");
  plugin.getActiveMarkdownView = () => ({ editor, file: sourceFile });
  plugin.getOpenMarkdownEditorForPath = (path) =>
    path === "mac_inbox.md" ? editor : undefined;
  const discovery = helpers.discoverMovableObsidianTaskTargets(sourceContent, 5, 0);
  const expected = helpers.captureInboxRouteExpected(discovery.targets);
  const result = await plugin.commitInboxRoute({
    editor,
    sourcePath: "mac_inbox.md",
    startLine: 5,
    expected,
    destinationPath: "Blocked.md",
  });
  assert.equal(result.ok, true, result.error || result.notice);
  const blocked = store.get("Blocked.md");
  const moved = blocked.split("\n").find((line) => /Triage me/.test(line));
  assert.match(moved, /^- \[\?\] #task Triage me/);
  assert.match(moved, /#prj_is_blocked/);
});

test("commitInboxRoute moves a counted run and refuses on identity drift", async () => {
  {
    const { plugin, store, editor, sourceContent } = routedCommitFixture();
    const discovery = helpers.discoverMovableObsidianTaskTargets(sourceContent, 5, 1);
    assert.equal(discovery.actualCount, 2);
    const expected = helpers.captureInboxRouteExpected(discovery.targets);
    const result = await plugin.commitInboxRoute({
      editor,
      sourcePath: "mac_inbox.md",
      startLine: 5,
      additionalTaskCount: 1,
      expected,
      destinationPath: "Health.md",
    });
    assert.equal(result.ok, true);
    assert.equal(result.count, 2);
    assert.equal(result.notice, "Moved 2 tasks to Health");
    assert.equal(result.handledRefs.length, 2);
    assert.match(store.get("Health.md"), /Second/);
    assert.match(store.get("Health.md"), /\^second/);
  }
  {
    const { plugin, store, editor, sourceContent } = routedCommitFixture();
    const before = new Map(store);
    const discovery = helpers.discoverMovableObsidianTaskTargets(sourceContent, 5, 0);
    const expected = helpers.captureInboxRouteExpected(discovery.targets);
    // The action dropped the block ID: the re-discovered task is not the same.
    replaceSourceLine(editor, 5, "- [ ] #task Triage me rewritten");
    const result = await plugin.commitInboxRoute({
      editor,
      sourcePath: "mac_inbox.md",
      startLine: 5,
      expected,
      destinationPath: "Health.md",
    });
    assert.equal(result.ok, false);
    assert.match(result.reason, /changed/);
    assert.match(result.notice, /still in mac_inbox/);
    assert.deepEqual(Array.from(store.entries()), Array.from(before.entries()));
  }
  {
    // No expected snapshot means no move: the route never guesses.
    const { plugin, store, editor } = routedCommitFixture();
    const before = new Map(store);
    const result = await plugin.commitInboxRoute({
      editor,
      sourcePath: "mac_inbox.md",
      startLine: 5,
      destinationPath: "Health.md",
    });
    assert.equal(result.ok, false);
    assert.deepEqual(Array.from(store.entries()), Array.from(before.entries()));
  }
});

test("reviewOutcomeResolves treats route like lane and link-today", () => {
  assert.equal(helpers.reviewOutcomeResolves("new", { kind: "route" }, "2026-10-06"), true);
  assert.equal(helpers.reviewOutcomeResolves("next", { kind: "route" }, "2026-10-06"), true);
  assert.equal(helpers.reviewOutcomeResolves("pre", { kind: "route" }, "2026-10-06"), false);
  assert.equal(helpers.reviewOutcomeResolves("post", { kind: "route" }, "2026-10-06"), false);
  assert.equal(helpers.reviewOutcomeResolves("new", { kind: "lane" }, "2026-10-06"), true);
  assert.equal(helpers.reviewOutcomeResolves("new", { kind: "link-today" }, "2026-10-06"), true);
  assert.equal(helpers.reviewOutcomeResolves("new", null, "2026-10-06"), false);
});

test("nav api inboxRoute v1 delegates, shapes, and never throws", async () => {
  const { plugin } = inboxVault();
  const api = helpers.createDependencyNavApi(plugin);
  assert.equal(api.version, 3);
  assert.equal(api.inboxRoute.version, 1);
  assert.equal((api.inboxRoute?.version ?? 0) >= 1, true);
  assert.equal(api.inboxRoute.isInboxNote("mac_inbox.md"), true);
  assert.equal(api.inboxRoute.isInboxNote("Health.md"), false);
  assert.equal(Object.isFrozen(api.inboxRoute), true);

  const stub = {
    isInboxNotePath: () => true,
    promptInboxRoute: async () => ({ kind: "move", path: "Health.md", name: "Health" }),
    commitInboxRoute: async () => ({
      ok: true,
      count: 1,
      destinationName: "Health",
      destinationPath: "Health.md",
      notice: "Moved to Health",
      handledRefs: [{ path: "mac_inbox.md", line: 5, raw: "- [ ] #task x" }],
      destinationAnchor: { path: "Health.md", line: 9, blockId: "x", text: "- [ ] #task x ^x" },
    }),
  };
  const stubApi = helpers.createDependencyNavApi(stub);
  assert.deepEqual(await stubApi.inboxRoute.prompt({}), {
    kind: "move",
    path: "Health.md",
    name: "Health",
  });
  const committed = await stubApi.inboxRoute.commit({});
  assert.equal(committed.ok, true);
  assert.equal(committed.name, "Health");
  assert.equal(committed.count, 1);
  assert.equal(committed.notice, "Moved to Health");
  assert.equal(committed.handledRefs.length, 1);
  assert.deepEqual(committed.destinationAnchor, {
    path: "Health.md",
    line: 9,
    blockId: "x",
    text: "- [ ] #task x ^x",
  });
  assert.equal(Object.isFrozen(committed.destinationAnchor), true);

  // Misshapen plugin results normalize instead of leaking.
  const looseApi = helpers.createDependencyNavApi({
    promptInboxRoute: async () => ({ kind: "weird" }),
    commitInboxRoute: async () => ({ ok: true }),
  });
  assert.deepEqual(await looseApi.inboxRoute.prompt({}), { kind: "cancel" });
  const looseCommit = await looseApi.inboxRoute.commit({});
  assert.equal(looseCommit.ok, true);
  assert.equal(looseCommit.name, "");
  assert.equal(looseCommit.count, 0);
  assert.equal(looseCommit.destinationAnchor, null);

  // Throwing and rejecting plugins fall back without rejecting.
  const throwingApi = helpers.createDependencyNavApi({
    isInboxNotePath() { throw new Error("gone"); },
    promptInboxRoute() { throw new Error("gone"); },
    commitInboxRoute: async () => { throw new Error("gone"); },
  });
  assert.equal(throwingApi.inboxRoute.isInboxNote("mac_inbox.md"), false);
  assert.deepEqual(await throwingApi.inboxRoute.prompt({}), { kind: "stay" });
  const throwingCommit = await throwingApi.inboxRoute.commit({});
  assert.equal(throwingCommit.ok, false);

  // A null plugin (after unload) keeps today's behavior available.
  const nullApi = helpers.createDependencyNavApi(null);
  assert.equal(nullApi.inboxRoute.version, 1);
  assert.equal(nullApi.inboxRoute.isInboxNote("mac_inbox.md"), false);
  assert.deepEqual(await nullApi.inboxRoute.prompt({}), { kind: "stay" });
  assert.deepEqual(await nullApi.inboxRoute.commit({}), {
    ok: false,
    name: "",
    count: 0,
    notice: "",
    handledRefs: [],
    reason: "unavailable",
  });
});

test("relocateInboxRouteTargets re-finds routed tasks by identity, not by line", () => {
  // An in-place rewrite on the same line resolves.
  {
    const expected = helpers.captureInboxRouteExpected([
      { line: 5, rawLine: "- [ ] #task Triage me ^abc" },
    ]);
    const found = helpers.relocateInboxRouteTargets(
      "- [ ] #task Triage me [p::2] ^abc",
      expected,
    );
    assert.equal(found.valid, true);
    assert.deepEqual(found.targets, [
      { line: 0, rawLine: "- [ ] #task Triage me [p::2] ^abc" },
    ]);
  }
  // The gkeep repro: the write regroups the row under a new `### Blocked`
  // heading two lines lower, with `[?]`, new fields, and a SCHEDULE LOG child.
  {
    const keepLink =
      '[💡](https://keep.google.com/u/0/#NOTE/1a223b41e9c.baee9b9014be605b "Open in Google Keep")';
    const before =
      `- [ ] #task Take abby to a Funplex somewhere! ${keepLink} [created::2026-11-28]`;
    const afterTask =
      `- [?] #task Take abby to a Funplex somewhere! ${keepLink} [fresh:: 2026-11-29] [created::2026-11-28] [priority:: high] [scheduled:: 2026-12-07]`;
    const after = [
      "## Tasks",
      "`⚪ 0 open` · `🔵 0 next/wip` · [`🔴 1 blocked`](#Tasks#Blocked) · [`🟢 3 done/canceled`](#Tasks#Done%20&%20Canceled)",
      "",
      "### Blocked",
      "",
      afterTask,
      "\t- 🗓️ **SCHEDULE LOG**",
      "\t\t- *2026-11-29 09:40 · 2026-12-07* — 🎲 P0 → P1 · in **8** (3–8) days",
    ].join("\n");
    const expected = helpers.captureInboxRouteExpected([{ line: 5, rawLine: before }]);
    // Identity strips the checkbox, inline fields, emoji dates, and block ID.
    assert.equal(
      helpers.normalizeInboxRouteTaskIdentity(before),
      helpers.normalizeInboxRouteTaskIdentity(afterTask),
    );
    const found = helpers.relocateInboxRouteTargets(after, expected);
    assert.equal(found.valid, true);
    assert.deepEqual(found.targets, [{ line: 5, rawLine: afterTask }]);
  }
  // A `^abc` task regrouped below another task resolves by its ID.
  {
    const before = "- [ ] #task Triage me ^abc\n- [ ] #task Second ^second";
    const discovery = helpers.discoverMovableObsidianTaskTargets(before, 0, 0);
    const expected = helpers.captureInboxRouteExpected(discovery.targets);
    const after = "- [ ] #task Second ^second\n\n### Blocked\n\n- [?] #task Triage me [scheduled:: 2099-01-01] ^abc";
    const found = helpers.relocateInboxRouteTargets(after, expected);
    assert.equal(found.valid, true);
    assert.equal(found.targets.length, 1);
    assert.match(found.targets[0].rawLine, /\^abc/);
  }
  // A dropped block ID returns missing: the ID is authoritative, with no
  // text fallback.
  {
    const expected = helpers.captureInboxRouteExpected([
      { line: 5, rawLine: "- [ ] #task Triage me ^abc" },
    ]);
    const found = helpers.relocateInboxRouteTargets(
      "- [ ] #task Triage me rewritten",
      expected,
    );
    assert.equal(found.valid, false);
    assert.equal(found.reason, "missing");
    assert.match(found.error, /changed/);
  }
  // Two open ID-less rows with the same text return ambiguous: the move
  // never picks by the old line number.
  {
    const content = "- [ ] #task Same thing\n- [ ] #task Same thing";
    const expected = helpers.captureInboxRouteExpected([
      { line: 0, rawLine: "- [ ] #task Same thing" },
    ]);
    const found = helpers.relocateInboxRouteTargets(content, expected);
    assert.equal(found.valid, false);
    assert.equal(found.reason, "ambiguous");
    assert.match(found.error, /more than one/);
  }
  // A closed `[x]` row with the same text does not cause ambiguity.
  {
    const content = "- [x] #task Same thing\n- [ ] #task Same thing";
    const expected = helpers.captureInboxRouteExpected([
      { line: 0, rawLine: "- [ ] #task Same thing" },
    ]);
    const found = helpers.relocateInboxRouteTargets(content, expected);
    assert.equal(found.valid, true);
    assert.deepEqual(found.targets, [{ line: 1, rawLine: "- [ ] #task Same thing" }]);
  }
  // In a counted run of two, the first task regrouping below the second
  // still resolves both, sorted by line.
  {
    const before = "- [ ] #task One ^a1\n- [ ] #task Two ^b1";
    const discovery = helpers.discoverMovableObsidianTaskTargets(before, 0, 1);
    assert.equal(discovery.actualCount, 2);
    const expected = helpers.captureInboxRouteExpected(discovery.targets);
    const after = "- [ ] #task Two ^b1\n\n### Blocked\n\n- [?] #task One [scheduled:: 2099-01-01] ^a1";
    const found = helpers.relocateInboxRouteTargets(after, expected);
    assert.equal(found.valid, true);
    assert.deepEqual(
      found.targets.map((target) => target.line),
      [0, 4],
    );
    assert.match(found.targets[1].rawLine, /\^a1/);
  }
  // A `^prj` line never matches, even by block ID.
  {
    const expected = helpers.captureInboxRouteExpected([
      { line: 0, rawLine: "- [ ] #task Ship it ^prj" },
    ]);
    const found = helpers.relocateInboxRouteTargets("- [ ] #task Ship it ^prj", expected);
    assert.equal(found.valid, false);
    assert.equal(found.reason, "missing");
  }
  // An empty snapshot never resolves: the route never guesses.
  {
    const found = helpers.relocateInboxRouteTargets("- [ ] #task Triage me ^abc", []);
    assert.equal(found.valid, false);
    assert.equal(found.reason, "missing");
  }
});

test("commitInboxRoute moves the routed task after a regrouping write", async () => {
  for (const withId of [true, false]) {
    const { plugin, store, editor, sourceContent } = routedCommitFixture();
    const base = withId
      ? sourceContent
      : sourceContent.replace("- [ ] #task Triage me ^abc", "- [ ] #task Triage me");
    store.set("mac_inbox.md", base);
    editor.content = base;
    const discovery = helpers.discoverMovableObsidianTaskTargets(base, 5, 0);
    const expected = helpers.captureInboxRouteExpected(discovery.targets);
    // Simulate the priority write: the routed task, with its child, sits
    // under a new `### Blocked` heading at a lower line with `[?]`,
    // `[priority:: high]`, `[scheduled:: …]`, and a SCHEDULE LOG child.
    const moved = withId
      ? "- [?] #task Triage me [priority:: high] [scheduled:: 2099-01-01] ^abc"
      : "- [?] #task Triage me [priority:: high] [scheduled:: 2099-01-01]";
    editor.content = [
      "---",
      'type: "[[area]]"',
      "parent: [[inbox]]",
      "---",
      "",
      "## Tasks",
      "",
      "### Blocked",
      "",
      moved,
      "  - child kept",
      "  - 🗓️ **SCHEDULE LOG**",
      "    - *2026-11-29 09:40 · 2099-01-01* — 🎲 P0 → P1",
      "- [ ] #task Second ^second",
    ].join("\n");
    const result = await plugin.commitInboxRoute({
      editor,
      sourcePath: "mac_inbox.md",
      startLine: 5,
      expected,
      destinationPath: "Health.md",
    });
    assert.equal(result.ok, true, withId ? "with block ID" : "ID-less");
    assert.equal(result.count, 1);
    assert.equal(result.notice, "Moved to Health");
    const health = store.get("Health.md");
    assert.match(health, /Triage me/);
    assert.match(health, /child kept/);
    assert.match(health, /SCHEDULE LOG/);
    if (withId) {
      assert.match(health, /\^abc/);
    }
    const source = editor.getValue();
    assert.ok(!source.includes("Triage me"), withId ? "with block ID" : "ID-less");
    assert.match(source, /Second/);
    const cursor = editor.getCursor();
    const lineCount = source.split(/\r?\n/).length;
    assert.ok(cursor.line >= 0 && cursor.line < lineCount, "cursor stays in bounds");
  }
});
