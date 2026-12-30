// Copy card view coverage: rendering, keys, clipboard, snapshot, guards,
// and yank-block-id. Modelled on test-navigation-task-card-view.cjs and
// test-navigation-delete-guard.cjs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const test = require("node:test");
const { ElementStub, ModalStub, click, defer, flushDeferred } = require("./modal-harness.cjs");
const copyChipHelpers = require("./copy-chips-test-helpers.cjs").helpers;

global.window = { setTimeout: defer };

const openedModals = [];
const notices = [];
const originalLoad = Module._load;
function parseTestYaml(text) {
  const result = {};
  let inCopy = false;
  let currentCopyTemplate = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) {
      continue;
    }
    if (/^\s/.test(line)) {
      if (!inCopy) continue;
      if (/^\s{2}templates:\s*$/.test(line)) {
        result.copy = { templates: [] };
        continue;
      }
      const label = /^\s{4}- label:\s*(.*)$/.exec(line);
      if (label && result.copy && Array.isArray(result.copy.templates)) {
        currentCopyTemplate = { label: label[1].trim() };
        result.copy.templates.push(currentCopyTemplate);
        continue;
      }
      const field = /^\s{6}(key|template):\s*(.*)$/.exec(line);
      if (field && currentCopyTemplate) {
        const raw = field[2].trim();
        currentCopyTemplate[field[1]] =
          raw.length >= 2 &&
            ((raw.startsWith('"') && raw.endsWith('"')) ||
              (raw.startsWith("'") && raw.endsWith("'")))
            ? raw.slice(1, -1)
            : raw;
      }
      continue;
    }
    const match = /^([^:]+):(.*)$/.exec(line);
    if (!match) {
      throw new Error("malformed yaml");
    }
    const key = match[1].trim();
    let value = match[2].trim();
    inCopy = key === "copy" && value === "";
    currentCopyTemplate = null;
    if (value === "" || value === "null" || value === "~") {
      result[key] = null;
    } else {
      result[key] = value;
    }
  }
  return result;
}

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
      parseYaml: parseTestYaml,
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
  CopyCardModal,
  buildCopyCardModel,
  resolveCopyCardKey,
  formatCopiedNotice,
  resetCopyCardTemplatesCache,
} = helpers;

const STYLES = fs.readFileSync(
  path.join(__dirname, "../plugins/bob-navigation-hotkeys/styles.css"),
  "utf8",
);

function flattenText(element) {
  return [element.textContent, ...element.children.map(flattenText)]
    .filter(Boolean)
    .join(" ");
}

function descendants(element) {
  return element.children.flatMap((child) => [child, ...descendants(child)]);
}

function byClass(element, className) {
  return descendants(element).filter(
    (item) => item.classes && item.classes.includes(className),
  );
}

function keyEvent(key, extras = {}) {
  return {
    key,
    preventDefault() {
      this.defaultPrevented = true;
    },
    stopPropagation() {
      this.propagationStopped = true;
    },
    defaultPrevented: false,
    propagationStopped: false,
    ...extras,
  };
}

function bryanModel(overrides = {}) {
  return buildCopyCardModel({
    filePath: "bob.md",
    basePath: "/Users/bbugyi/bob",
    homePath: "/Users/bbugyi",
    task: {
      state: "ready",
      line: 1,
      blockId: "bank-records",
      title: "Use records to start tracking bank transactions",
    },
    templates: [
      { label: "Task ref", key: "t", template: "the ^{block_id} task in the {path}" },
    ],
    ...overrides,
  });
}

function openCard(model, onCopy, onSuccess) {
  openedModals.length = 0;
  const modal = new CopyCardModal(
    {},
    {
      model,
      onCopy: onCopy || (async () => ({ ok: true })),
      onSuccess,
    },
  );
  modal.open();
  return modal;
}

function nextTurn() {
  return new Promise((resolve) => setImmediate(resolve));
}

test("styles: copy card tokens exist and shared key-card rules are untouched", () => {
  for (const token of [
    ".modal.bob-copy-card-modal",
    ".bob-copy-card-row",
    "grid-template-columns: 28px 9.5em minmax(0, 1fr) 20px",
    ".bob-copy-card-divider",
    ".bob-copy-card-live",
    "@media (max-width: 480px)",
    "is-nudge",
    "overflow: auto",
  ]) {
    assert.ok(STYLES.includes(token), token);
  }
  assert.match(
    STYLES,
    /\.bob-copy-card-rows\s*\{[^}]*overflow:\s*auto/s,
    "the row list scrolls while the status and footer stay pinned",
  );
  assert.match(
    STYLES,
    /@media \(max-width: 480px\)[\s\S]*?\.bob-copy-card-label\s*\{[^}]*white-space: normal/s,
    "narrow labels wrap instead of truncating",
  );
  assert.ok(STYLES.includes("width: min(600px, 92vw)"));
  assert.ok(STYLES.includes("max-height: min(75vh, 840px)"));
  assert.ok(STYLES.includes(".bob-key-card-key"));
  assert.ok(STYLES.includes(".bob-cnp-hint"));
});

test("render: rows, keycaps, ARIA, divider, and footer chip", () => {
  const modal = openCard(bryanModel());
  assert.ok(modal.modalEl.classes.includes("bob-copy-card-modal"));
  assert.equal(modal.modalEl.attributes.role, "dialog");
  assert.equal(modal.modalEl.attributes["aria-modal"], "true");
  assert.equal(modal.rowsEl.attributes.role, "listbox");
  assert.ok(modal.rowsEl.attributes["aria-activedescendant"]);

  const rows = byClass(modal.contentEl, "bob-copy-card-row");
  assert.equal(rows.length, 7);
  const keys = byClass(modal.contentEl, "bob-copy-card-key").map((el) => el.textContent);
  assert.deepEqual(keys, ["P", "F", "N", "L", "I", "K", "T"]);
  for (const row of rows) {
    assert.equal(row.attributes.role, "option");
    assert.ok(row.attributes["aria-selected"] === "true" || row.attributes["aria-selected"] === "false");
  }
  const selected = rows.filter((row) => row.classes.includes("is-selected"));
  assert.equal(selected.length, 1);
  assert.match(flattenText(selected[0]), /Path/);

  const dividers = byClass(modal.contentEl, "bob-copy-card-divider");
  assert.equal(dividers.length, 1);
  assert.match(flattenText(dividers[0]), /TASK/);
  assert.match(flattenText(dividers[0]), /Use records/);

  const enters = byClass(modal.contentEl, "bob-copy-card-enter");
  assert.equal(enters.filter((el) => el.textContent === "↵").length, 1);

  const footerText = flattenText(modal.footerEl);
  assert.match(footerText, /copy path/);
  modal.close();
});

test("render: ready chip row with CHIP divider after TASK rows", () => {
  const model = bryanModel({
    copyChip: {
      state: "ready",
      chip: { form: "inline", label: "deploy", text: "run `just check` now", line: 0, from: 0, to: 1 },
      count: 1,
    },
  });
  const modal = openCard(model);
  const rows = byClass(modal.contentEl, "bob-copy-card-row");
  assert.equal(rows.length, 8);
  const keys = byClass(modal.contentEl, "bob-copy-card-key").map((el) => el.textContent);
  assert.deepEqual(keys, ["P", "F", "N", "L", "I", "K", "T", "C"]);
  const dividers = byClass(modal.contentEl, "bob-copy-card-divider");
  assert.equal(dividers.length, 2);
  assert.match(flattenText(dividers[0]), /TASK/);
  assert.match(flattenText(dividers[1]), /CHIP/);
  assert.ok(dividers[1].classes.includes("is-chip"));
  assert.ok(!dividers[0].classes.includes("is-chip"));
  assert.equal(byClass(dividers[1], "bob-copy-card-divider-title").length, 0);
  const chipRow = rows.find((row) => flattenText(row).includes("Chip"));
  assert.ok(chipRow);
  assert.match(flattenText(chipRow), /Chip · deploy/);
  modal.close();
});

test("render: BULLET divider sits after TASK and before CHIP with full title tooltip", () => {
  const model = bryanModel({
    bullet: {
      state: "ready",
      line: 2,
      blockId: "bank-8b06d52a",
      title: "$20.00 Google Cloud 4l2t4",
      occurrences: 1,
      nameable: false,
    },
    copyChip: {
      state: "ready",
      chip: { form: "inline", label: "deploy", text: "just check", line: 2, from: 4, to: 14 },
      count: 1,
    },
  });
  const modal = openCard(model);
  const dividers = byClass(modal.contentEl, "bob-copy-card-divider");
  assert.deepEqual(
    dividers.map((divider) =>
      byClass(divider, "bob-copy-card-divider-label")[0].textContent,
    ),
    ["TASK", "BULLET", "CHIP"],
  );
  const bulletDivider = dividers[1];
  assert.ok(bulletDivider.classes.includes("is-bullet"));
  const title = byClass(bulletDivider, "bob-copy-card-divider-title")[0];
  assert.equal(title.textContent, "$20.00 Google Cloud 4l2t4");
  assert.equal(title.attributes.title, "$20.00 Google Cloud 4l2t4");
  const keys = byClass(modal.contentEl, "bob-copy-card-key").map((el) => el.textContent);
  assert.deepEqual(keys, ["P", "F", "N", "L", "I", "K", "T", "B", "C"]);
  modal.setHighlight("bullet-link");
  assert.equal(modal.footerCopyLabelEl.textContent, "copy bullet link");
  modal.close();
});

test("render: no-ID Bullet fallback is dimmed and B announces its nudge", () => {
  let writes = 0;
  const modal = openCard(
    bryanModel({
      bullet: {
        state: "no-id",
        line: 2,
        blockId: null,
        title: "A note without an ID",
        occurrences: 0,
        nameable: true,
      },
    }),
    async () => {
      writes += 1;
      return { ok: true };
    },
  );
  const initialBulletRow = byClass(modal.contentEl, "bob-copy-card-row").find((row) =>
    row.attributes.id === "bob-copy-card-row-bullet-link",
  );
  assert.ok(initialBulletRow);
  assert.ok(initialBulletRow.classes.includes("is-unavailable"));
  assert.equal(initialBulletRow.attributes["aria-disabled"], "true");
  assert.equal(
    initialBulletRow.attributes["aria-label"],
    "Bullet link unavailable: none yet · Ctrl+6 names one",
  );
  modal.handleCopyCardKey(keyEvent("b"));
  const bulletRow = modal.rowEls.get("bullet-link");
  assert.equal(modal.highlightId, "bullet-link");
  assert.ok(bulletRow.classes.includes("is-nudge"));
  assert.equal(modal.liveEl.textContent, "none yet · Ctrl+6 names one");
  assert.equal(modal.footerCopyLabelEl.textContent, "copy bullet link");
  assert.equal(writes, 0);
  modal.close();
});

test("render: actionable no-ID Bullet names on B and Enter, with pending preview", async () => {
  const model = bryanModel({
    canNameBullet: true,
    bullet: { state: "no-id", line: 2, title: "A note", nameable: true },
  });
  let named = 0;
  const modal = openCard(model, null, null);
  modal.onName = async (row) => { named += 1; assert.equal(row.action, "name-then-copy"); };
  modal.handleCopyCardKey(keyEvent("b"));
  assert.equal(named, 1);
  assert.equal(modal.settled, true);
  modal.close();

  const second = openCard(model);
  const row = second.rowEls.get("bullet-link");
  assert.equal(row.attributes["aria-label"], "Bullet link: names a block ID first, then copies");
  assert.equal(second.footerCopyLabelEl.textContent, "copy path");
  assert.ok(byClass(row, "bob-copy-card-pending-id").some((el) => el.textContent === "^…"));
  second.setHighlight("bullet-link");
  assert.equal(second.footerCopyLabelEl.textContent, "name & copy bullet link");
  let entered = 0;
  second.onName = async () => { entered += 1; };
  second.handleCopyCardKey(keyEvent("Enter"));
  assert.equal(entered, 1);
  second.close();
});

test("render: task-scope CHIP title and ARIA label identify the task", () => {
  const model = bryanModel({
    copyChip: {
      state: "ready",
      scope: "task",
      chip: { form: "inline", label: "deploy", text: "just docs-check", line: 2, from: 4, to: 31 },
      count: 1,
    },
  });
  const modal = openCard(model);
  const chipDivider = byClass(modal.contentEl, "bob-copy-card-divider").find((el) =>
    el.classes.includes("is-chip"),
  );
  assert.ok(chipDivider);
  const title = byClass(chipDivider, "bob-copy-card-divider-title");
  assert.equal(title.length, 1);
  assert.equal(title[0].textContent, "in this task");
  const chipRow = byClass(modal.contentEl, "bob-copy-card-row").find((el) =>
    el.attributes["aria-label"] && el.attributes["aria-label"].startsWith("Chip · deploy"),
  );
  assert.ok(chipRow);
  assert.equal(chipRow.attributes["aria-label"], "Chip · deploy, in this task: just docs-check");
  modal.close();
});

test("render: ambiguous chip is a dimmed C row", () => {
  const model = bryanModel({
    copyChip: { state: "ambiguous", count: 2 },
  });
  const modal = openCard(model);
  const rows = byClass(modal.contentEl, "bob-copy-card-row");
  const chipRow = rows.find((row) => flattenText(row).includes("Chip"));
  assert.ok(chipRow);
  assert.ok(chipRow.classes.includes("is-unavailable"));
  assert.match(flattenText(chipRow), /2 chips on this line · move onto one/);
  const dividers = byClass(modal.contentEl, "bob-copy-card-divider");
  const chipDividers = dividers.filter((el) => el.classes.includes("is-chip"));
  assert.equal(chipDividers.length, 1);
  assert.match(flattenText(chipDividers[0]), /CHIP/);
  modal.close();
});

test("render: ambiguous task chip stays dimmed and has no divider title", () => {
  const model = bryanModel({
    copyChip: { state: "ambiguous", scope: "task", count: 2 },
  });
  const modal = openCard(model);
  const chipRow = byClass(modal.contentEl, "bob-copy-card-row").find((el) =>
    flattenText(el).includes("Chip"),
  );
  assert.ok(chipRow);
  assert.ok(chipRow.classes.includes("is-unavailable"));
  assert.match(flattenText(chipRow), /2 chips in this task · move onto one/);
  const chipDivider = byClass(modal.contentEl, "bob-copy-card-divider").find((el) =>
    el.classes.includes("is-chip"),
  );
  assert.ok(chipDivider);
  assert.equal(byClass(chipDivider, "bob-copy-card-divider-title").length, 0);
  modal.close();
});

test("render: dimmed, error, and collision rows", () => {
  const noId = buildCopyCardModel({
    filePath: "bob.md",
    basePath: "/Users/bbugyi/bob",
    homePath: "/Users/bbugyi",
    task: { state: "no-id", line: 0, blockId: null, title: "Add event note" },
    templates: [
      { label: "Task ref", key: "t", template: "the ^{block_id} task in the {path}" },
      { label: "Wiki link", key: null, template: "[[{task_id}]]" },
      { label: "Twin", key: "p", template: "[[{note_name}]]" },
    ],
  });
  const modal = openCard(noId);
  const rows = byClass(modal.contentEl, "bob-copy-card-row");
  const idRow = rows.find((row) => flattenText(row).includes("Block ID"));
  assert.ok(idRow.classes.includes("is-unavailable"));
  assert.equal(idRow.attributes["aria-disabled"], "true");
  assert.match(flattenText(idRow), /Ctrl\+6/);

  const taskRef = rows.find((row) => flattenText(row).includes("Task ref"));
  assert.ok(taskRef.classes.includes("is-unavailable"));
  assert.match(flattenText(taskRef), /needs a block ID/);

  const errorRow = rows.find((row) => flattenText(row).includes("Wiki link"));
  assert.ok(errorRow);
  assert.ok(errorRow.classes.includes("is-error"));
  assert.equal(errorRow.attributes["aria-disabled"], "true");
  assert.match(flattenText(errorRow), /did you mean/);

  const collision = rows.find((row) => flattenText(row).includes("Twin"));
  assert.ok(collision.classes.includes("is-collision"));
  assert.match(flattenText(collision), /key p is Path's/);
  assert.equal(collision.children.length, 4, "collision reason stays in the value column");
  assert.equal(byClass(collision, "bob-copy-card-reason").length, 1);
  modal.close();
});

test("footer chip follows the highlight", () => {
  const modal = openCard(bryanModel());
  assert.match(flattenText(modal.footerEl), /copy path/);
  modal.handleCopyCardKey(keyEvent("ArrowDown"));
  assert.match(flattenText(modal.footerEl), /copy file name/);
  for (let step = 0; step < 5; step += 1) {
    modal.handleCopyCardKey(keyEvent("ArrowDown"));
  }
  assert.equal(modal.highlightId, "template-1");
  assert.match(flattenText(modal.footerEl), /copy task ref/);
  modal.close();
});

test("key copies and closes after the write resolves, then notices", async () => {
  notices.length = 0;
  const writes = [];
  let noticed = null;
  const modal = openCard(
    bryanModel(),
    async (row) => {
      writes.push(row.value);
      return { ok: true };
    },
    async (row) => {
      noticed = formatCopiedNotice(row.value);
      notices.push(noticed);
    },
  );
  modal.handleCopyCardKey(keyEvent("t"));
  await nextTurn();
  await nextTurn();
  assert.deepEqual(writes, ["the ^bank-records task in the ~/bob/bob.md"]);
  assert.equal(modal.isOpen, false);
  assert.match(noticed, /Copied the \^bank-records task/);
  assert.ok(notices.length >= 1);
});

test("rejected write keeps the card open with the error", async () => {
  const modal = openCard(
    bryanModel(),
    async () => ({ ok: false, reason: "denied" }),
  );
  const statusScrolls = [];
  modal.statusEl.scrollIntoView = function scrollStatus(options) {
    statusScrolls.push(options);
  };
  modal.handleCopyCardKey(keyEvent("p"));
  await nextTurn();
  await nextTurn();
  assert.equal(modal.isOpen, true);
  assert.match(flattenText(modal.statusEl), /Couldn't copy: denied/);
  assert.deepEqual(statusScrolls[0], { block: "nearest", inline: "nearest" });
  modal.close();
});

test("double press during an in-flight write writes once", async () => {
  let writes = 0;
  let release = null;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const modal = openCard(bryanModel(), async () => {
    writes += 1;
    await gate;
    return { ok: true };
  });
  modal.handleCopyCardKey(keyEvent("p"));
  modal.handleCopyCardKey(keyEvent("f"));
  assert.equal(writes, 1);
  release();
  await nextTurn();
  await nextTurn();
  assert.equal(writes, 1);
  assert.equal(modal.isOpen, false);
});

test("snapshot: the card copies the frozen file after the active file switches", async () => {
  const os = require("node:os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "copy-card-snap-"));
  const previousXdg = process.env.XDG_CONFIG_HOME;
  const previousHome = process.env.HOME;
  const writes = [];
  global.navigator = global.navigator || {};
  const previousClipboard = global.navigator.clipboard;
  try {
    process.env.XDG_CONFIG_HOME = tmp;
    process.env.HOME = "/Users/bbugyi";
    fs.mkdirSync(path.join(tmp, "bob"), { recursive: true });
    fs.writeFileSync(path.join(tmp, "bob", "config.yml"), "plan:\n  max_ready_per_note: 5\n");
    resetCopyCardTemplatesCache();
    global.navigator.clipboard = {
      writeText: async (text) => {
        writes.push(text);
      },
    };

    const state = {
      activeFile: { path: "a.md", extension: "md" },
      editor: singleCursorEditor("- [ ] #task Ship A ^ship-a\n", [
        { anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } },
      ]),
    };
    state.view = {
      file: state.activeFile,
      editor: state.editor,
      getMode: () => "source",
    };
    openedModals.length = 0;
    const { plugin } = makePluginForGuards({
      activeFile: state.activeFile,
      editor: state.editor,
      view: state.view,
    });
    plugin.app.workspace.getActiveFile = () => state.activeFile;
    plugin.app.workspace.getActiveViewOfType = () => state.view;

    plugin.openCopyCard();
    assert.equal(openedModals.length, 1);
    const modal = openedModals[0];
    const pathRow = modal.copyCardModel.rows.find((entry) => entry.id === "path");
    const blockRow = modal.copyCardModel.rows.find((entry) => entry.id === "block-id");
    assert.equal(pathRow.value, "~/bob/a.md");
    assert.equal(blockRow.value, "ship-a");
    assert.equal(modal.copyCardModel.task.state, "ready");

    const switchToB = () => {
      state.activeFile = { path: "b.md", extension: "md" };
      state.editor = singleCursorEditor("- [ ] #task Ship B ^ship-b\n", [
        { anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } },
      ]);
      state.view = {
        file: state.activeFile,
        editor: state.editor,
        getMode: () => "source",
      };
    };
    switchToB();
    assert.equal(
      modal.copyCardModel.rows.find((entry) => entry.id === "path").value,
      "~/bob/a.md",
    );
    assert.equal(
      modal.copyCardModel.rows.find((entry) => entry.id === "block-id").value,
      "ship-a",
    );
    modal.handleCopyCardKey(keyEvent("p"));
    await nextTurn();
    await nextTurn();
    assert.deepEqual(writes, ["~/bob/a.md"]);
    assert.equal(modal.isOpen, false);

    state.activeFile = { path: "a.md", extension: "md" };
    state.editor = singleCursorEditor("- [ ] #task Ship A ^ship-a\n", [
      { anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } },
    ]);
    state.view = {
      file: state.activeFile,
      editor: state.editor,
      getMode: () => "source",
    };
    openedModals.length = 0;
    writes.length = 0;
    plugin.openCopyCard();
    const second = openedModals[0];
    switchToB();
    assert.equal(
      second.copyCardModel.rows.find((entry) => entry.id === "block-id").value,
      "ship-a",
    );
    second.handleCopyCardKey(keyEvent("i"));
    await nextTurn();
    await nextTurn();
    assert.deepEqual(writes, ["ship-a"]);
    assert.equal(second.isOpen, false);
  } finally {
    if (previousXdg === undefined) {
      delete process.env.XDG_CONFIG_HOME;
    } else {
      process.env.XDG_CONFIG_HOME = previousXdg;
    }
    if (previousHome === undefined) {
      delete process.env.HOME;
    } else {
      process.env.HOME = previousHome;
    }
    global.navigator.clipboard = previousClipboard;
    resetCopyCardTemplatesCache();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("refused key moves the highlight and fills the live region", () => {
  const noId = buildCopyCardModel({
    filePath: "bob.md",
    basePath: "/Users/bbugyi/bob",
    homePath: "/Users/bbugyi",
    task: { state: "no-id", line: 0, blockId: null, title: "Add event note" },
    templates: [],
  });
  const modal = openCard(noId);
  assert.equal(modal.highlightId, "path");
  modal.handleCopyCardKey(keyEvent("i"));
  assert.equal(modal.highlightId, "block-id");
  assert.match(modal.liveEl.textContent, /Ctrl\+6/);
  assert.equal(modal.isOpen, true);
  modal.close();
});

test("Esc closes without writing", async () => {
  let writes = 0;
  const modal = openCard(bryanModel(), async () => {
    writes += 1;
    return { ok: true };
  });
  modal.handleCopyCardKey(keyEvent("Escape"));
  await nextTurn();
  assert.equal(writes, 0);
  assert.equal(modal.isOpen, false);
});

test("q and Ctrl+[ close without writing", async () => {
  for (const event of [
    keyEvent("q"),
    keyEvent("[", { ctrlKey: true }),
    keyEvent("x", { ctrlKey: true, code: "BracketLeft" }),
  ]) {
    let writes = 0;
    const modal = openCard(bryanModel(), async () => {
      writes += 1;
      return { ok: true };
    });
    modal.handleCopyCardKey(event);
    await nextTurn();
    assert.equal(writes, 0);
    assert.equal(modal.isOpen, false);
  }
});

test("footer shows q as a close key", () => {
  const modal = openCard(bryanModel());
  const footer = flattenText(modal.footerEl);
  assert.match(footer, /esc.*q.*close/i);
  modal.close();
});

test("clicking a copyable row copies it; clicking a dimmed row refuses", async () => {
  const writes = [];
  const noId = buildCopyCardModel({
    filePath: "bob.md",
    basePath: "/Users/bbugyi/bob",
    homePath: "/Users/bbugyi",
    task: { state: "no-id", line: 0, blockId: null, title: "Add event note" },
    templates: [],
  });
  const modal = openCard(noId, async (row) => {
    writes.push(row.value);
    return { ok: true };
  });
  const rows = byClass(modal.contentEl, "bob-copy-card-row");
  const pathRow = rows.find((row) => flattenText(row).includes("Path"));
  click(pathRow);
  await nextTurn();
  await nextTurn();
  assert.deepEqual(writes, ["~/bob/bob.md"]);

  const second = openCard(noId, async (row) => {
    writes.push(row.value);
    return { ok: true };
  });
  const dimmed = byClass(second.contentEl, "bob-copy-card-row").find((row) =>
    flattenText(row).includes("Block ID"),
  );
  click(dimmed);
  await nextTurn();
  assert.equal(writes.length, 1);
  assert.equal(second.isOpen, true);
  assert.match(second.liveEl.textContent, /Ctrl\+6/);
  second.close();
  modal.close();
});

function makePluginForGuards(options = {}) {
  const plugin = Object.create(NavigationHotkeysPlugin.prototype);
  const activeFile = options.activeFile === undefined ? { path: "bob.md", extension: "md" } : options.activeFile;
  const editor = options.editor === undefined ? null : options.editor;
  const view =
    options.view === undefined
      ? editor
        ? { file: activeFile, editor, getMode: () => "source" }
        : null
      : options.view;
  plugin.app = {
    plugins: { plugins: options.plugins || {} },
    workspace: {
      getActiveFile: () => activeFile,
      getActiveViewOfType: () => view,
    },
    vault: { adapter: { getBasePath: () => "/Users/bbugyi/bob" } },
  };
  if (typeof options.resolveLinkTargetFile === "function") {
    plugin.resolveLinkTargetFile = options.resolveLinkTargetFile;
  }
  if (typeof options.readLinkPickerNoteContent === "function") {
    plugin.readLinkPickerNoteContent = options.readLinkPickerNoteContent;
  }
  plugin.isMarkdownFile = (file) => Boolean(file) && file.extension === "md";
  plugin.getActiveMarkdownFile = function () {
    const file = this.app.workspace.getActiveFile();
    if (!this.isMarkdownFile(file)) {
      return null;
    }
    return file;
  };
  return { plugin, editor, view };
}

function singleCursorEditor(content, selections) {
  return {
    getValue: () => content,
    listSelections: () => selections,
  };
}

test("openCopyCard: task scope follows the task, excludes nested tasks, and degrades with v1", () => {
  const content = [
    "- [ ] #task Deploy docs ^deploy",
    "  - run ``copy[deploy]: just `docs` \\| deploy  ``",
    "  - [ ] #task Nested ^nested",
    "    - `copy: nested-only`",
  ].join("\n");
  const requests = [];
  const chipApi = {
    version: 2,
    chipAt(request) {
      requests.push(request);
      return copyChipHelpers.copyChipAt(request);
    },
    flash() { return true; },
  };
  const copyPlugins = { "bob-chips": { api: { copyChips: chipApi } } };
  const selections = [{ anchor: { line: 0, ch: 5 }, head: { line: 0, ch: 5 } }];
  openedModals.length = 0;
  const { plugin } = makePluginForGuards({
    activeFile: { path: "deploy.md", extension: "md" },
    editor: singleCursorEditor(content, selections),
    plugins: copyPlugins,
  });
  plugin.openCopyCard();
  let modal = openedModals[0];
  let chip = modal.copyCardModel.rows.find((entry) => entry.id === "chip");
  assert.ok(chip);
  assert.equal(chip.state, "ready");
  assert.equal(chip.chipScope, "task");
  assert.equal(chip.value, "just `docs` | deploy  ");
  assert.equal(chip.copyChip.line, 1);
  const cardScope = requests.at(-1).scope.lines;
  const taskScopeApi = helpers.createDependencyNavApi(null).taskScope;
  assert.deepEqual(taskScopeApi.at({ lines: content.split("\n"), line: 0 }).lines, cardScope);
  modal.close();

  openedModals.length = 0;
  const legacy = makePluginForGuards({
    activeFile: { path: "deploy.md", extension: "md" },
    editor: singleCursorEditor(content, selections),
    plugins: { "bob-copy-chips": { api: { copyChips: chipApi } } },
  }).plugin;
  legacy.openCopyCard();
  chip = openedModals[0].copyCardModel.rows.find((entry) => entry.id === "chip");
  assert.equal(chip.state, "ready");
  assert.equal(chip.value, "just `docs` | deploy  ");
  openedModals[0].close();

  const parentOnlyNestedChip = [
    "- [ ] #task Parent ^parent",
    "  - [ ] #task Nested ^nested",
    "    - `copy: nested-only`",
  ].join("\n");
  openedModals.length = 0;
  const parent = makePluginForGuards({
    activeFile: { path: "nested.md", extension: "md" },
    editor: singleCursorEditor(parentOnlyNestedChip, [
      { anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } },
    ]),
    plugins: copyPlugins,
  }).plugin;
  parent.openCopyCard();
  assert.equal(openedModals[0].copyCardModel.rows.find((entry) => entry.id === "chip"), undefined);
  openedModals[0].close();

  openedModals.length = 0;
  const nested = makePluginForGuards({
    activeFile: { path: "nested.md", extension: "md" },
    editor: singleCursorEditor(parentOnlyNestedChip, [
      { anchor: { line: 1, ch: 3 }, head: { line: 1, ch: 3 } },
    ]),
    plugins: copyPlugins,
  }).plugin;
  nested.openCopyCard();
  chip = openedModals[0].copyCardModel.rows.find((entry) => entry.id === "chip");
  assert.equal(chip.value, "nested-only");
  assert.equal(chip.chipScope, "task");
  openedModals[0].close();

  const taskLineChip = [
    "- [ ] #task Source chip ``copy: task-line`` ^source-chip",
    "  - cursor on this chipless child note",
  ].join("\n");
  openedModals.length = 0;
  const childCursor = makePluginForGuards({
    activeFile: { path: "source.md", extension: "md" },
    editor: singleCursorEditor(taskLineChip, [
      { anchor: { line: 1, ch: 5 }, head: { line: 1, ch: 5 } },
    ]),
    plugins: copyPlugins,
  }).plugin;
  childCursor.openCopyCard();
  chip = openedModals[0].copyCardModel.rows.find((entry) => entry.id === "chip");
  assert.equal(chip.value, "task-line");
  assert.equal(chip.chipScope, "task");
  assert.equal(chip.copyChip.line, 0);
  openedModals[0].close();

  const outsideTask = ["- ordinary bullet", "  - `copy: outside`"].join("\n");
  openedModals.length = 0;
  const outside = makePluginForGuards({
    activeFile: { path: "outside.md", extension: "md" },
    editor: singleCursorEditor(outsideTask, [
      { anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } },
    ]),
    plugins: copyPlugins,
  }).plugin;
  outside.openCopyCard();
  assert.equal(openedModals[0].copyCardModel.rows.find((entry) => entry.id === "chip"), undefined);
  openedModals[0].close();

  const inFence = [
    "- [ ] #task Fence task ^fence-task",
    "  ```js",
    "  `copy: inert`",
    "  ```",
  ].join("\n");
  openedModals.length = 0;
  const fenced = makePluginForGuards({
    activeFile: { path: "fence.md", extension: "md" },
    editor: singleCursorEditor(inFence, [
      { anchor: { line: 2, ch: 5 }, head: { line: 2, ch: 5 } },
    ]),
    plugins: copyPlugins,
  }).plugin;
  fenced.openCopyCard();
  assert.equal(openedModals[0].copyCardModel.rows.find((entry) => entry.id === "chip"), undefined);
  openedModals[0].close();

  const mixedSelection = [
    "- [ ] #task First ^first",
    "  - child",
    "- [ ] #task Second `copy: line-only` ^second",
  ].join("\n");
  openedModals.length = 0;
  const mixed = makePluginForGuards({
    activeFile: { path: "mixed.md", extension: "md" },
    editor: singleCursorEditor(mixedSelection, [
      { anchor: { line: 0, ch: 3 }, head: { line: 2, ch: 25 } },
    ]),
    plugins: copyPlugins,
  }).plugin;
  mixed.openCopyCard();
  chip = openedModals[0].copyCardModel.rows.find((entry) => entry.id === "chip");
  assert.equal(chip.chipScope, "cursor");
  assert.equal(chip.value, "line-only");
  openedModals[0].close();

  const v1Plugins = {
    "bob-chips": {
      api: {
        copyChips: {
          version: 1,
          chipAt(request) {
            return copyChipHelpers.copyChipAt({
              lines: request.lines,
              line: request.line,
              ch: request.ch,
            });
          },
        },
      },
    },
  };
  openedModals.length = 0;
  const v1 = makePluginForGuards({
    activeFile: { path: "deploy.md", extension: "md" },
    editor: singleCursorEditor(content, selections),
    plugins: v1Plugins,
  }).plugin;
  v1.openCopyCard();
  assert.equal(openedModals[0].copyCardModel.rows.find((entry) => entry.id === "chip"), undefined);
  openedModals[0].close();
});

test("openCopyCard: naming API closes first, names captured line, and copies the canonical link", async () => {
  const content = "- A bare note bullet";
  const selections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];
  const calls = [];
  const namingApi = {
    version: 1,
    async nameLine(args) {
      calls.push(args);
      assert.equal(openedModals[0].isOpen, false);
      return { state: "named", id: "named-note" };
    },
  };
  const { plugin, editor } = makePluginForGuards({
    activeFile: { path: "A note.md", extension: "md" },
    editor: singleCursorEditor(content, selections),
    plugins: { "block-id-prompt": { api: { blockIdNaming: namingApi } } },
  });
  plugin.readDependencyVaultFileList = () => ["A note.md"];
  const writes = [];
  const previousClipboard = globalThis.navigator && globalThis.navigator.clipboard;
  globalThis.navigator.clipboard = { writeText: async (value) => writes.push(value) };
  notices.length = 0;
  openedModals.length = 0;
  try {
    plugin.openCopyCard();
    const modal = openedModals[0];
    const row = modal.copyCardModel.rows.find((entry) => entry.id === "bullet-link");
    assert.equal(row.action, "name-then-copy");
    modal.handleCopyCardKey(keyEvent("b"));
    await nextTurn();
    await nextTurn();
    assert.equal(calls.length, 1);
    assert.deepEqual(
      { editor: calls[0].editor, file: calls[0].file, line: calls[0].line, expectedText: calls[0].expectedText },
      { editor, file: { path: "A note.md", extension: "md" }, line: 0, expectedText: content },
    );
    assert.deepEqual(writes, ["[[A note#^named-note]]"]);
    assert.deepEqual(notices, ["Named ^named-note · copied [[A note#^named-note]]"]);
  } finally {
    globalThis.navigator.clipboard = previousClipboard;
  }
});

test("B names the selected requirement through Block ID Prompt and copies its link", async () => {
  const bid = require("./block-id-prompt-harness.cjs");
  const lines = [
    "- [ ] #task Ship import ^ship",
    "  - [ ] Read file",
    "    - [-] Empty input [created_at:: 2026-12-27T10:30]",
    "      - Example ^sample",
  ];
  const editor = bid.createEditor(lines.join("\n"));
  editor.setCursor({ line: 2, ch: 9 });
  const prompt = new bid.Plugin();
  prompt.app = { workspace: { getLeavesOfType: () => [] } };
  prompt.scanTimer = null;
  let source;
  prompt.openBlockIdNamingPrompt = (request) => { source = request; };
  const blockIdNaming = bid.helpers.createBlockIdNamingApi(prompt);
  const { plugin } = makePluginForGuards({
    editor,
    plugins: { "block-id-prompt": { api: { blockIdNaming } } },
  });
  plugin.readDependencyVaultFileList = () => ["bob.md"];
  const writes = [];
  const previousClipboard = globalThis.navigator.clipboard;
  globalThis.navigator.clipboard = { writeText: async (value) => writes.push(value) };
  openedModals.length = 0;
  notices.length = 0;
  try {
    plugin.openCopyCard();
    openedModals[0].handleCopyCardKey(keyEvent("b"));
    await nextTurn();
    assert.equal(source.line, 2);
    const { suggestion } = await bid.helpers.resolvePromptBlockIdSuggestion(prompt, source);
    assert.equal(suggestion, "empty-input");
    const modal = new bid.helpers.BlockIdPromptModal(prompt.app, prompt, source);
    modal.input = { getValue: () => "SHIP" };
    await modal.submit();
    assert.match(bid.lastNotice(), /already exists/);
    assert.equal(editor.getValue(), lines.join("\n"));
    assert.deepEqual(writes, []);
    modal.input = { getValue: () => suggestion };
    await modal.submit();
    await nextTurn();
    lines[2] += " ^empty-input";
    assert.equal(editor.getValue(), lines.join("\n"));
    assert.deepEqual(writes, ["[[bob#^empty-input]]"]);
    assert.deepEqual(notices, ["Named ^empty-input · copied [[bob#^empty-input]]"]);
  } finally {
    globalThis.navigator.clipboard = previousClipboard;
  }
});

test("openCopyCard: name-and-copy cancellation is silent with unchanged clipboard", async () => {
  const content = "- A bare note bullet";
  const selections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];
  const namingApi = { version: 1, async nameLine() { return { state: "cancelled" }; } };
  const { plugin } = makePluginForGuards({
    activeFile: { path: "A note.md", extension: "md" },
    editor: singleCursorEditor(content, selections),
    plugins: { "block-id-prompt": { api: { blockIdNaming: namingApi } } },
  });
  plugin.readDependencyVaultFileList = () => ["A note.md"];
  const writes = [];
  const previousClipboard = globalThis.navigator && globalThis.navigator.clipboard;
  globalThis.navigator.clipboard = { writeText: async (value) => writes.push(value) };
  notices.length = 0;
  openedModals.length = 0;
  try {
    plugin.openCopyCard();
    const modal = openedModals[0];
    modal.handleCopyCardKey(keyEvent("b"));
    await nextTurn();
    await nextTurn();
    assert.deepEqual(writes, []);
    assert.deepEqual(notices, []);
  } finally {
    globalThis.navigator.clipboard = previousClipboard;
  }
});

test("openCopyCard: name-and-copy refusal reports its reason", async () => {
  const content = "- A bare note bullet";
  const selections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];
  const namingApi = {
    version: 1,
    async nameLine() { return { state: "refused", reason: "the bullet changed" }; },
  };
  const { plugin } = makePluginForGuards({
    activeFile: { path: "A note.md", extension: "md" },
    editor: singleCursorEditor(content, selections),
    plugins: { "block-id-prompt": { api: { blockIdNaming: namingApi } } },
  });
  plugin.readDependencyVaultFileList = () => ["A note.md"];
  const writes = [];
  const previousClipboard = globalThis.navigator && globalThis.navigator.clipboard;
  globalThis.navigator.clipboard = { writeText: async (value) => writes.push(value) };
  notices.length = 0;
  openedModals.length = 0;
  try {
    plugin.openCopyCard();
    openedModals[0].handleCopyCardKey(keyEvent("b"));
    await nextTurn();
    await nextTurn();
    assert.deepEqual(writes, []);
    assert.deepEqual(notices, ["the bullet changed"]);
  } finally {
    globalThis.navigator.clipboard = previousClipboard;
  }
});

test("openCopyCard: named-but-not-copied keeps the name and reports the clipboard failure", async () => {
  const content = "- A bare note bullet";
  const selections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];
  const namingApi = {
    version: 1,
    async nameLine() { return { state: "named", id: "named-note" }; },
  };
  const { plugin } = makePluginForGuards({
    activeFile: { path: "A note.md", extension: "md" },
    editor: singleCursorEditor(content, selections),
    plugins: { "block-id-prompt": { api: { blockIdNaming: namingApi } } },
  });
  plugin.readDependencyVaultFileList = () => ["A note.md"];
  const previousClipboard = globalThis.navigator && globalThis.navigator.clipboard;
  globalThis.navigator.clipboard = { writeText: async () => { throw new Error("denied"); } };
  notices.length = 0;
  openedModals.length = 0;
  try {
    plugin.openCopyCard();
    openedModals[0].handleCopyCardKey(keyEvent("b"));
    await nextTurn();
    await nextTurn();
    assert.equal(notices.length, 1);
    assert.match(notices[0], /^Named \^named-note · couldn't copy: /);
  } finally {
    globalThis.navigator.clipboard = previousClipboard;
  }
});

test("openCopyCard: absent or old naming API leaves the bullet row dimmed", () => {
  const content = "- A bare note bullet";
  const selections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];
  for (const plugins of [
    {},
    { "block-id-prompt": {} },
    { "block-id-prompt": { api: {} } },
    { "block-id-prompt": { api: { blockIdNaming: { version: 0 } } } },
    { "block-id-prompt": { api: { blockIdNaming: { version: 1 } } } },
  ]) {
    openedModals.length = 0;
    const { plugin } = makePluginForGuards({
      activeFile: { path: "A note.md", extension: "md" },
      editor: singleCursorEditor(content, selections),
      plugins,
    });
    plugin.readDependencyVaultFileList = () => ["A note.md"];
    plugin.openCopyCard();
    const row = openedModals[0].copyCardModel.rows.find((entry) => entry.id === "bullet-link");
    assert.equal(row.state, "unavailable");
    assert.ok(!row.action);
    assert.equal(row.reason, "none yet · Ctrl+6 names one");
    openedModals[0].close();
  }
});

test("openCopyCard: a stale name flow never copies or notifies after a newer open", async () => {
  const content = "- A bare note bullet";
  const selections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];
  let release = null;
  const gate = new Promise((resolve) => { release = resolve; });
  const namingApi = {
    version: 1,
    async nameLine() {
      await gate;
      return { state: "named", id: "stale-note" };
    },
  };
  const { plugin } = makePluginForGuards({
    activeFile: { path: "A note.md", extension: "md" },
    editor: singleCursorEditor(content, selections),
    plugins: { "block-id-prompt": { api: { blockIdNaming: namingApi } } },
  });
  plugin.readDependencyVaultFileList = () => ["A note.md"];
  const writes = [];
  const previousClipboard = globalThis.navigator && globalThis.navigator.clipboard;
  globalThis.navigator.clipboard = { writeText: async (value) => writes.push(value) };
  notices.length = 0;
  openedModals.length = 0;
  try {
    plugin.openCopyCard();
    const stale = openedModals[0];
    stale.handleCopyCardKey(keyEvent("b"));
    await nextTurn();
    plugin.openCopyCard();
    assert.equal(openedModals.length, 2);
    release();
    await nextTurn();
    await nextTurn();
    assert.deepEqual(writes, []);
    assert.deepEqual(notices, []);
    openedModals[1].close();
  } finally {
    globalThis.navigator.clipboard = previousClipboard;
  }
});

test("openCopyCard: name-and-copy writes the bullet line and copies one notice", async () => {
  let text = "- A bare note bullet";
  const selections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];
  const editor = {
    getValue: () => text,
    getLine: () => text,
    listSelections: () => selections,
    replaceRange: (replacement, from) => {
      text = text.slice(0, from.ch) + replacement + text.slice(from.ch);
    },
  };
  const namingApi = {
    version: 1,
    async nameLine({ editor: target, line, expectedText }) {
      assert.equal(target, editor);
      assert.equal(line, 0);
      assert.equal(expectedText, "- A bare note bullet");
      target.replaceRange(" ^real-note", { line: 0, ch: expectedText.length }, { line: 0, ch: expectedText.length });
      return { state: "named", id: "real-note" };
    },
  };
  const { plugin } = makePluginForGuards({
    activeFile: { path: "A note.md", extension: "md" },
    editor,
    plugins: { "block-id-prompt": { api: { blockIdNaming: namingApi } } },
  });
  plugin.readDependencyVaultFileList = () => ["A note.md"];
  const writes = [];
  const previousClipboard = globalThis.navigator && globalThis.navigator.clipboard;
  globalThis.navigator.clipboard = { writeText: async (value) => writes.push(value) };
  notices.length = 0;
  openedModals.length = 0;
  try {
    plugin.openCopyCard();
    openedModals[0].handleCopyCardKey(keyEvent("b"));
    await nextTurn();
    await nextTurn();
    await nextTurn();
    assert.equal(text, "- A bare note bullet ^real-note");
    assert.deepEqual(writes, ["[[A note#^real-note]]"]);
    assert.deepEqual(notices, ["Named ^real-note · copied [[A note#^real-note]]"]);
  } finally {
    globalThis.navigator.clipboard = previousClipboard;
  }
});

test("openCopyCard: reading view, multiple cursors, and no editor yield no TASK group", () => {
  const content = "- [ ] #task Ship it ^ship\n";
  const selections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];

  for (const variant of [
    { view: { file: { path: "bob.md" }, editor: singleCursorEditor(content, selections), getMode: () => "preview" } },
    {
      view: {
        file: { path: "bob.md" },
        editor: singleCursorEditor(content, [
          { anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } },
          { anchor: { line: 0, ch: 1 }, head: { line: 0, ch: 1 } },
        ]),
        getMode: () => "source",
      },
    },
    { view: null, editor: null },
  ]) {
    openedModals.length = 0;
    const { plugin } = makePluginForGuards({
      activeFile: { path: "bob.md", extension: "md" },
      editor: variant.editor || null,
      view: variant.view === undefined ? null : variant.view,
    });
    plugin.openCopyCard();
    assert.equal(openedModals.length, 1);
    const modal = openedModals[0];
    assert.ok(modal instanceof CopyCardModal);
    assert.equal(modal.copyCardModel.task.state, "none");
    assert.ok(modal.copyCardModel.rows.every((row) => row.group === "file"));
    modal.close();
  }
});

test("openCopyCard: Task Links resolve sync in-file and async across notes", async (t) => {
  const os = require("node:os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "copy-card-links-"));
  const previousXdg = process.env.XDG_CONFIG_HOME;
  const previousHome = process.env.HOME;
  process.env.XDG_CONFIG_HOME = tmp;
  process.env.HOME = "/Users/bbugyi";
  fs.mkdirSync(path.join(tmp, "bob"), { recursive: true });
  fs.writeFileSync(
    path.join(tmp, "bob", "config.yml"),
    'copy:\n  templates:\n    - label: Task ref\n      key: t\n      template: "the ^{block_id} task in the {path} file"\n',
  );
  resetCopyCardTemplatesCache();
  t.after(() => {
    if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousXdg;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    resetCopyCardTemplatesCache();
  });
  const sameNoteSource = [
    "- [x] #task In this note ^linked",
    "- [ ] (09:00 - 09:25) — WORK",
    "  - [[#^linked|A linked task]]",
  ].join("\n");
  const sameNoteSelections = [{ anchor: { line: 2, ch: 8 }, head: { line: 2, ch: 8 } }];
  openedModals.length = 0;
  const sameNote = makePluginForGuards({
    activeFile: { path: "daily.md", extension: "md" },
    editor: singleCursorEditor(sameNoteSource, sameNoteSelections),
    resolveLinkTargetFile(target, sourcePath) {
      assert.equal(target, "#^linked");
      assert.equal(sourcePath, "daily.md");
      return { path: "daily.md", extension: "md" };
    },
  }).plugin;
  const syncResult = sameNote.openCopyCard();
  assert.equal(syncResult, undefined);
  assert.equal(openedModals.length, 1);
  let model = openedModals[0].copyCardModel;
  assert.equal(model.task.linked, true);
  assert.equal(model.task.path, "daily.md");
  assert.equal(model.task.title, "In this note");
  assert.equal(model.rows.find((entry) => entry.id === "block-id").value, "linked");
  assert.equal(model.rows.find((entry) => entry.id === "template-1").value,
    "the ^linked task in the ~/bob/daily.md file");
  assert.equal(model.rows.find((entry) => entry.id === "path").value, "~/bob/daily.md");
  let linkedDivider = byClass(openedModals[0].contentEl, "bob-copy-card-divider")[0];
  assert.match(flattenText(linkedDivider), /LINKED TASK/);
  assert.equal(
    byClass(linkedDivider, "bob-copy-card-divider-title")[0].attributes.title,
    "daily.md",
  );
  openedModals[0].close();

  const linkLine = "  - [[tasks#^linked|A linked task]]";
  const source = ["- [ ] (09:00 - 09:25) — WORK", linkLine].join("\n");
  const selections = [{ anchor: { line: 1, ch: 8 }, head: { line: 1, ch: 8 } }];
  const chipRequests = [];
  const chipApi = {
    version: 2,
    chipAt(request) {
      chipRequests.push(request);
      return null;
    },
  };
  openedModals.length = 0;
  const crossNote = makePluginForGuards({
    activeFile: { path: "daily.md", extension: "md" },
    editor: singleCursorEditor(source, selections),
    plugins: { "bob-chips": { api: { copyChips: chipApi } } },
    resolveLinkTargetFile: () => ({ path: "tasks/task note.md", extension: "md" }),
    readLinkPickerNoteContent: async (path, file) => {
      assert.equal(path, "tasks/task note.md");
      assert.equal(file.path, path);
      return "- [ ] #task Cross-note task ^linked";
    },
  }).plugin;
  const asyncResult = crossNote.openCopyCard();
  assert.equal(typeof asyncResult.then, "function");
  assert.equal(openedModals.length, 0);
  await asyncResult;
  assert.equal(openedModals.length, 1);
  model = openedModals[0].copyCardModel;
  assert.equal(model.task.title, "Cross-note task");
  assert.equal(model.task.path, "tasks/task note.md");
  assert.equal(model.rows.find((entry) => entry.id === "path").value, "~/bob/daily.md");
  assert.equal(model.rows.find((entry) => entry.id === "template-1").value,
    "the ^linked task in the ~/bob/tasks/task note.md file");
  linkedDivider = byClass(openedModals[0].contentEl, "bob-copy-card-divider")[0];
  assert.match(flattenText(linkedDivider), /LINKED TASK/);
  assert.equal(
    byClass(linkedDivider, "bob-copy-card-divider-title")[0].attributes.title,
    "tasks/task note.md",
  );
  assert.equal(chipRequests.length, 1);
  assert.equal(Object.hasOwn(chipRequests[0], "scope"), false);
  openedModals[0].close();
});

test("openCopyCard: a newer open or changed source buffer drops a pending linked read", async () => {
  const linkLine = "  - [[tasks#^linked|A linked task]]";
  let sourceText = ["- [ ] (09:00 - 09:25) — WORK", linkLine].join("\n");
  const selections = [{ anchor: { line: 1, ch: 8 }, head: { line: 1, ch: 8 } }];
  const editor = {
    getValue: () => sourceText,
    listSelections: () => selections,
  };
  const activeFile = { path: "daily.md", extension: "md" };
  const view = { file: activeFile, editor, getMode: () => "source" };
  const pendingReads = [];
  const { plugin } = makePluginForGuards({
    activeFile,
    editor,
    view,
    resolveLinkTargetFile: () => ({ path: "tasks.md", extension: "md" }),
    readLinkPickerNoteContent: () => new Promise((resolve) => pendingReads.push(resolve)),
  });

  openedModals.length = 0;
  const staleNewer = plugin.openCopyCard();
  sourceText = "Plain prose";
  plugin.openCopyCard();
  assert.equal(openedModals.length, 1);
  pendingReads[0]("- [ ] #task Linked ^linked");
  await staleNewer;
  assert.equal(openedModals.length, 1);
  openedModals[0].close();

  sourceText = ["- [ ] (09:00 - 09:25) — WORK", linkLine].join("\n");
  openedModals.length = 0;
  const staleBuffer = plugin.openCopyCard();
  sourceText = sourceText + "\nChanged while reading";
  pendingReads[1]("- [ ] #task Linked ^linked");
  await staleBuffer;
  assert.equal(openedModals.length, 0);
});

test("openCopyCard: an owning task wins over a Task Link child note", () => {
  const content = [
    "- [ ] #task Parent task ^parent",
    "  - [[other#^linked|A linked task]]",
  ].join("\n");
  const selections = [{ anchor: { line: 1, ch: 8 }, head: { line: 1, ch: 8 } }];
  openedModals.length = 0;
  const plugin = makePluginForGuards({
    editor: singleCursorEditor(content, selections),
    resolveLinkTargetFile() {
      throw new Error("owner should win before resolving the link");
    },
  }).plugin;
  plugin.openCopyCard();
  assert.equal(openedModals[0].copyCardModel.task.linked, false);
  assert.equal(openedModals[0].copyCardModel.task.title, "Parent task");
  assert.equal(openedModals[0].copyCardModel.rows.find((entry) => entry.id === "block-id").value, "parent");
  openedModals[0].close();
});

test("yank-block-id copies the bare id, and reports no task or no id", async () => {
  global.navigator = global.navigator || {};
  const writes = [];
  global.navigator.clipboard = {
    writeText: async (text) => {
      writes.push(text);
    },
  };
  const content = "- [ ] #task Ship it ^ship\n";
  const selections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];
  const { plugin } = makePluginForGuards({
    editor: singleCursorEditor(content, selections),
    view: {
      file: { path: "bob.md" },
      editor: singleCursorEditor(content, selections),
      getMode: () => "source",
    },
  });
  notices.length = 0;
  const ok = await plugin.yankTaskBlockId();
  assert.equal(ok, true);
  assert.deepEqual(writes, ["ship"]);
  assert.match(notices.at(-1), /Copied ship\b/);

  writes.length = 0;
  notices.length = 0;
  const noIdContent = "- [ ] #task Ship it\n";
  const noIdSelections = [{ anchor: { line: 0, ch: 3 }, head: { line: 0, ch: 3 } }];
  const noId = makePluginForGuards({
    editor: singleCursorEditor(noIdContent, noIdSelections),
    view: {
      file: { path: "bob.md" },
      editor: singleCursorEditor(noIdContent, noIdSelections),
      getMode: () => "source",
    },
  });
  const refused = await noId.plugin.yankTaskBlockId();
  assert.equal(refused, false);
  assert.equal(writes.length, 0);
  assert.match(notices.at(-1), /no block ID/i);

  notices.length = 0;
  const prose = makePluginForGuards({
    editor: singleCursorEditor("hello\n", [{ anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } }]),
    view: {
      file: { path: "bob.md" },
      editor: singleCursorEditor("hello\n", [{ anchor: { line: 0, ch: 0 }, head: { line: 0, ch: 0 } }]),
      getMode: () => "source",
    },
  });
  const none = await prose.plugin.yankTaskBlockId();
  assert.equal(none, false);
  assert.match(notices.at(-1), /No task at the cursor/);
  delete global.navigator.clipboard;
});

test("yank-block-id follows Task Links and notices unresolved targets", async () => {
  global.navigator = global.navigator || {};
  const writes = [];
  global.navigator.clipboard = { writeText: async (text) => writes.push(text) };
  const content = "  - [[tasks#^linked|A linked task]]";
  const selections = [{ anchor: { line: 0, ch: 8 }, head: { line: 0, ch: 8 } }];
  const editor = singleCursorEditor(content, selections);
  const view = { file: { path: "daily.md" }, editor, getMode: () => "source" };
  const plugin = makePluginForGuards({
    activeFile: { path: "daily.md", extension: "md" },
    editor,
    view,
    resolveLinkTargetFile: () => ({ path: "tasks.md", extension: "md" }),
    readLinkPickerNoteContent: async () => "- [ ] #task Linked task ^linked",
  }).plugin;
  notices.length = 0;
  assert.equal(await plugin.yankTaskBlockId(), true);
  assert.deepEqual(writes, ["linked"]);

  writes.length = 0;
  notices.length = 0;
  plugin.readLinkPickerNoteContent = async () => "- [ ] #task Other task ^other";
  assert.equal(await plugin.yankTaskBlockId(), false);
  assert.deepEqual(writes, []);
  assert.equal(notices.at(-1), "^linked not found in tasks.md");
  delete global.navigator.clipboard;
});

test("render: tenth keyless template shows add key: to bind and stays copyable", async () => {
  const templates = [];
  for (let index = 0; index < 10; index += 1) {
    templates.push({
      label: `Row ${index + 1}`,
      template: `{note_name}-${index + 1}`,
    });
  }
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: "/Users/bbugyi/bob",
    homePath: "/Users/bbugyi",
    task: { state: "none" },
    templates,
  });
  const tenth = model.rows.find((entry) => entry.id === "template-10");
  assert.equal(tenth.state, "ready");
  assert.equal(tenth.key, null);
  assert.equal(tenth.reason, "add key: to bind");
  assert.equal(tenth.value, "bob-10");
  const writes = [];
  const modal = openCard(model, async (row) => {
    writes.push(row.value);
    return { ok: true };
  });
  const rowEl = byClass(modal.contentEl, "bob-copy-card-row").find((entry) =>
    flattenText(entry).includes("Row 10"),
  );
  assert.match(flattenText(rowEl), /add key: to bind/);
  assert.equal(rowEl.classes.includes("is-unavailable"), false);
  assert.equal(byClass(rowEl, "bob-copy-card-reason").length, 1);
  modal.setHighlight("template-10");
  modal.handleCopyCardKey(keyEvent("Enter"));
  await nextTurn();
  await nextTurn();
  assert.deepEqual(writes, ["bob-10"]);
});

test("selection and refusal scroll the row nearest into view", () => {
  const templates = [];
  for (let index = 0; index < 10; index += 1) {
    templates.push({
      label: `Row ${index + 1}`,
      template: `{note_name}-${index + 1}`,
    });
  }
  const model = buildCopyCardModel({
    filePath: "bob.md",
    basePath: "/Users/bbugyi/bob",
    homePath: "/Users/bbugyi",
    task: { state: "no-id", line: 0, blockId: null, title: "Add event note" },
    templates,
  });
  const modal = openCard(model);
  const seen = [];
  const originalReveal = modal.revealCopyCardRow.bind(modal);
  modal.revealCopyCardRow = function reveal(rowId) {
    seen.push(rowId);
    originalReveal(rowId);
  };
  modal.setHighlight("template-10");
  assert.equal(modal.highlightId, "template-10");
  assert.equal(seen.at(-1), "template-10");
  const tenthEl = modal.rowEls.get("template-10");
  const tenthScrolls = [];
  tenthEl.scrollIntoView = function scrollRow(options) {
    tenthScrolls.push(options);
  };
  modal.revealCopyCardRow("template-10");
  assert.deepEqual(tenthScrolls[0], { block: "nearest", inline: "nearest" });
  modal.handleCopyCardKey(keyEvent("i"));
  assert.equal(modal.highlightId, "block-id");
  assert.equal(seen.at(-1), "block-id");
  modal.close();
});

test("hover does not move the keyboard highlight", () => {
  const modal = openCard(bryanModel());
  assert.equal(modal.highlightId, "path");
  const fileName = byClass(modal.contentEl, "bob-copy-card-row").find((entry) =>
    flattenText(entry).includes("File name"),
  );
  for (const type of ["mouseover", "mouseenter", "pointerover"]) {
    if (typeof fileName.listeners?.[type] === "function") {
      fileName.listeners[type]({ type });
    }
  }
  assert.equal(modal.highlightId, "path");
  modal.close();
});

test("render: Note link and Task link rows show their link previews", () => {
  const modal = openCard(bryanModel());
  const text = flattenText(modal.contentEl);
  assert.match(text, /Note link/);
  assert.match(text, /\[\[bob\]\]/);
  assert.match(text, /Task link/);
  assert.match(text, /\[\[bob#\^bank-records\]\]/);
  assert.ok(!text.includes("Absolute path"));
  assert.ok(!text.includes("Absolute"));
  const keys = byClass(modal.contentEl, "bob-copy-card-key").map((el) => el.textContent);
  assert.ok(keys.includes("L"));
  assert.ok(keys.includes("K"));
  modal.close();
});

test("keys wrap among copyable rows and refused T stays on the dimmed row", () => {
  const noId = buildCopyCardModel({
    filePath: "bob.md",
    basePath: "/Users/bbugyi/bob",
    homePath: "/Users/bbugyi",
    task: { state: "no-id", line: 0, blockId: null, title: "Add event note" },
    templates: [
      { label: "Task ref", key: "t", template: "the ^{block_id} task in the {path} file" },
    ],
  });
  const modal = openCard(noId);
  const copyable = noId.rows.filter((entry) => entry.state === "ready" || entry.state === "collision");
  modal.setHighlight(copyable[copyable.length - 1].id);
  modal.handleCopyCardKey(keyEvent("ArrowDown"));
  assert.equal(modal.highlightId, copyable[0].id);
  modal.handleCopyCardKey(keyEvent("ArrowUp"));
  assert.equal(modal.highlightId, copyable[copyable.length - 1].id);
  modal.handleCopyCardKey(keyEvent("t"));
  assert.equal(modal.highlightId, "template-1");
  assert.match(modal.liveEl.textContent, /needs a block ID/);
  assert.equal(modal.isOpen, true);
  modal.close();
});

test("openCopyCard and yank-block-id reject a fenced nested example", async () => {
  const content = [
    "- [ ] #task Parent ^parent",
    "  ```",
    "  - [ ] #task Example ^example",
    "  ```",
    "  - code:",
    "    ~~~~",
    "    - [ ] #task Nested ^nested",
    "    ~~~~",
    "",
  ].join("\n");
  global.navigator = global.navigator || {};
  const writes = [];
  global.navigator.clipboard = {
    writeText: async (text) => {
      writes.push(text);
    },
  };
  for (const line of [2, 6]) {
    const selections = [{ anchor: { line, ch: 4 }, head: { line, ch: 4 } }];
    openedModals.length = 0;
    notices.length = 0;
    const { plugin } = makePluginForGuards({
      editor: singleCursorEditor(content, selections),
      view: {
        file: { path: "bob.md" },
        editor: singleCursorEditor(content, selections),
        getMode: () => "source",
      },
    });
    plugin.openCopyCard();
    const modal = openedModals[0];
    assert.equal(modal.copyCardModel.task.state, "none");
    assert.ok(modal.copyCardModel.rows.every((row) => row.group === "file"));
    modal.close();
    const yanked = await plugin.yankTaskBlockId();
    assert.equal(yanked, false);
    assert.match(notices.at(-1), /No task at the cursor/);
  }
  assert.equal(writes.length, 0);
  delete global.navigator.clipboard;
});

const draftReport = {
  ok: true, text: "Fix parser\n- [ ] CRLF\n- **Test Ideas**\n  - first\n  - second",
  left_out: [{ kind: "subtask", count: 1 }], raised: 1,
};

function draftHarness(t, overrides = {}, version = 1) {
  const old = global.Platform;
  global.Platform = { isDesktopApp: true };
  t.after(() => { global.Platform = old; });
  const requests = [];
  const writes = [];
  const api = { version, render: (snapshot) => new Promise((resolve) => {
    requests.push({ snapshot, resolve });
  }) };
  const text = "- [x] #task First\r\n- [ ] #task Next ^next";
  const { plugin } = makePluginForGuards({
    editor: singleCursorEditor(text, [{ head: { line: 0, ch: 4 } }]),
    plugins: { "bob-ledger-tools": { api: { captureDraft: api } } },
    ...overrides,
  });
  plugin.copyCardRow = async (row) => { writes.push(row.value); return { ok: true }; };
  return { plugin, text, requests, writes };
}

test("Capture draft comes last in TASK, reserves d when hidden and preserves the preview snapshot", async (t) => {
  const template = { label: "Custom", key: "d", template: "Task {block_id}" };
  for (const captureDraft of [false, true]) {
    const model = bryanModel({ captureDraft, templates: [template] });
    const collision = model.rows.find((row) => row.label === "Custom");
    assert.equal(collision.key, null);
    assert.equal(collision.reason, "key d is Capture draft's");
    assert.equal(resolveCopyCardKey(model, keyEvent("Enter"), { highlightId: collision.id }).type, "copy");
    assert.equal(resolveCopyCardKey(model, keyEvent("d")).type, captureDraft ? "queue-draft" : "consume");
    if (captureDraft) assert.equal(model.rows.at(-1).id, "capture-draft");
  }
  const { plugin, requests, text, writes } = draftHarness(t);
  plugin.openCopyCard();
  const modal = openedModals.at(-1);
  const before = modal.copyCardModel;
  assert.equal(before.task.state, "no-id");
  assert.equal(before.rows.find((r) => r.id === "block-id").state, "unavailable");
  assert.equal(modal.highlightId, "path");
  assert.equal(modal.rowEls.get("capture-draft").attributes["aria-busy"], "true");
  assert.deepEqual(requests[0].snapshot, { text, line: 0, path: "bob.md" });
  modal.rowsEl.scrollTop = 7;
  requests[0].resolve(draftReport);
  await nextTurn();
  const row = modal.rowEls.get("capture-draft");
  assert.equal(modal.rowsEl.scrollTop, 7);
  assert.equal(modal.highlightId, "path");
  assert.deepEqual(writes, []);
  assert.equal(modal.copyCardModel.rows[0], before.rows[0]);
  assert.ok(Object.isFrozen(modal.copyCardModel.rows));
  assert.match(row.attributes["aria-label"], /Fix parser · 5 lines/);
  assert.equal(byClass(row, "bob-copy-card-value")[0].attributes.title, draftReport.text);
  assert.deepEqual(byClass(row, "bob-copy-card-draft-line").map((el) => el.textContent),
    draftReport.text.split("\n").slice(0, 4));
  assert.match(flattenText(row), /\+1 line · leaves out 1 subtask · 1 bullet moved up/);
  modal.handleCopyCardKey(keyEvent("d"));
  await nextTurn();
  assert.deepEqual(writes, [draftReport.text]);
  assert.equal(notices.at(-1), "Copied capture draft · 5 lines · left out 1 subtask · 1 bullet moved up");
});

test("one early D, click, Enter or second Cmd+Y copies exactly once on success", async (t) => {
  const { plugin, requests, writes } = draftHarness(t);
  for (const action of ["d", "click", "Enter", "y"]) {
    writes.length = 0;
    plugin.openCopyCard();
    const modal = openedModals.at(-1);
    modal.copyCardPlatform = "darwin";
    modal.handleCopyCardKey(keyEvent("ArrowUp"));
    assert.equal(modal.highlightId, "capture-draft");
    if (action === "click") click(modal.rowEls.get("capture-draft"));
    else modal.handleCopyCardKey(keyEvent(action, { metaKey: action === "y" }));
    assert.equal(modal.draftQueued, true);
    assert.equal(modal.busy, false);
    modal.handleCopyCardKey(keyEvent("d"));
    assert.deepEqual(writes, []);
    requests.at(-1).resolve(draftReport);
    await nextTurn();
    assert.deepEqual(writes, [draftReport.text]);
    assert.equal(modal.isOpen, false);
  }
});

test("draft activation cancels on another action, moving away, any close or a stale open", async (t) => {
  const { plugin, requests, writes } = draftHarness(t);
  for (const action of ["p", "ArrowDown", "Escape", "q", "[", "close", "reopen"]) {
    writes.length = 0;
    plugin.openCopyCard();
    const request = requests.at(-1);
    const modal = openedModals.at(-1);
    modal.handleCopyCardKey(keyEvent("d"));
    if (action === "reopen") plugin.openCopyCard();
    else if (action === "close") modal.close();
    else modal.handleCopyCardKey(keyEvent(action, { ctrlKey: action === "[" }));
    request.resolve(draftReport);
    await nextTurn();
    if (action === "p") assert.deepEqual(writes, [modal.copyCardModel.rows[0].value]);
    else assert.deepEqual(writes, [], action);
    if (action === "reopen") assert.equal(openedModals.at(-1).copyCardModel.rows.at(-1).state, "pending");
    if (modal.isOpen) modal.close();
    if (openedModals.at(-1).isOpen) openedModals.at(-1).close();
  }
});

test("queued draft refusals dim the row and explain why without touching the clipboard", async (t) => {
  const { plugin, requests, writes } = draftHarness(t);
  for (const reason of ["not a task", "no task text", "would change this note", "update bob to copy a capture draft", "timed out"]) {
    plugin.openCopyCard();
    const modal = openedModals.at(-1);
    modal.handleCopyCardKey(keyEvent("d"));
    requests.at(-1).resolve({ ok: false, message: reason });
    await nextTurn();
    assert.equal(modal.highlightId, "capture-draft");
    assert.equal(modal.rowEls.get("capture-draft").attributes["aria-disabled"], "true");
    assert.equal(modal.liveEl.textContent, reason);
    assert.equal(modal.isOpen, true);
    modal.close();
  }
  assert.deepEqual(writes, []);
});

test("linked drafts reuse exactly the resolved target buffer and never run on an unresolved link", async (t) => {
  let reads = 0;
  let content = "- [ ] #task First\n- [x] #task Closed ^target";
  const { plugin, requests } = draftHarness(t, {
    editor: singleCursorEditor("- [[work#^target|Task]]", [{ head: { line: 0, ch: 3 } }]),
    resolveLinkTargetFile: () => ({ path: "work.md", extension: "md" }),
    readLinkPickerNoteContent: async () => { reads++; return content; },
  });
  await plugin.openCopyCard();
  assert.equal(reads, 1);
  assert.deepEqual(requests[0].snapshot, { text: content, line: 1, path: "work.md" });
  openedModals.at(-1).close();
  content = "";
  await plugin.openCopyCard();
  const model = openedModals.at(-1).copyCardModel;
  assert.equal(requests.length, 1);
  assert.equal(model.task.state, "unresolved");
  assert.equal(model.rows.some((r) => r.id === "capture-draft"), false);
  openedModals.at(-1).close();
});

test("no draft request or row without desktop and the v1 API", (t) => {
  const { plugin, requests } = draftHarness(t, {}, 2);
  for (const mode of ["version", "mobile", "missing"]) {
    const plugins = plugin.app.plugins.plugins;
    if (mode === "mobile") {
      plugins["bob-ledger-tools"].api.captureDraft.version = 1;
      global.Platform.isDesktopApp = false;
    }
    if (mode === "missing") {
      global.Platform.isDesktopApp = true;
      delete plugins["bob-ledger-tools"];
    }
    plugin.openCopyCard();
    assert.equal(openedModals.at(-1).rowEls.has("capture-draft"), false);
    openedModals.at(-1).close();
  }
  assert.deepEqual(requests, []);
});
