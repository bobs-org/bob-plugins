"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { H, Document, makeBeatsPlugin, reset: resetSharedHarness } = require("./beats-harness.cjs");

function reset() {
  H.cabinetSnapshotsResetForTests();
  resetSharedHarness();
}

const NOTE = "post.md";

function version(ordinal, overrides = {}) {
  return {
    id: `post_2026-12-${String(ordinal).padStart(2, "0")}_2012--${String(ordinal).padStart(12, "a")}`,
    ordinal,
    captured: `2026-12-${String(ordinal).padStart(2, "0")}T20:12-0400`,
    label: "",
    words: 1435 + ordinal,
    words_delta: ordinal === 1 ? null : 1,
    mode: "reading",
    text: "kept",
    readings: [{ path: `ref/post-${ordinal}.md` }],
    ...overrides,
  };
}

function history(count, overrides = {}) {
  return {
    live: { changed: true, words_delta: -1 },
    versions: Array.from({ length: count }, (_, index) => version(index + 1)),
    ...overrides,
  };
}

function makePlugin(snapshots, { refs = {}, texts = {}, liveText = "", diffs = null, withDiff = true } = {}) {
  const harness = makeBeatsPlugin({ text: liveText || "# live\n" });
  const { plugin, calls } = harness;
  const opened = [];
  const printCalls = [];
  const diffCalls = [];
  const refCache = new Map(Object.entries(refs));
  plugin.proseNoteCardSnapshot = (path) => path === NOTE ? { path, status: "ready", snapshots } : null;
  plugin.proseNoteCardProviderApi = () => {
    const api = {
      printSnapshot: async (path, id) => {
        printCalls.push([path, id]);
        if (!Object.prototype.hasOwnProperty.call(texts, id)) return { ok: false, code: "missing", message: "Saved text is unavailable." };
        return { ok: true, text: texts[id] };
      },
    };
    if (withDiff) {
      api.diffSnapshot = async (path, options) => {
        diffCalls.push([path, options]);
        if (typeof diffs === "function") return diffs(path, options);
        if (diffs) return { ok: true, report: diffs };
        return { ok: false, code: "missing", message: "Comparison is unavailable." };
      };
    }
    return api;
  };
  plugin.homeCardOpenPath = (path) => { opened.push(path); return true; };
  plugin.scheduleProseNoteCardRefresh = () => { calls.snapshotRefreshes = (calls.snapshotRefreshes || 0) + 1; };
  plugin.app.vault.getAbstractFileByPath = (path) => refCache.has(path) ? { path } : null;
  plugin.app.metadataCache.getFileCache = (file) => refCache.get(file?.path) || null;
  return { plugin, calls, opened, printCalls, diffCalls, refCache };
}

function diffReport(overrides = {}) {
  return {
    schema_version: 1,
    command: "prose.diff",
    capabilities: ["prose_diff_v1"],
    sections: [
      {
        state: "changed",
        title: "3.2 Memory",
        words: { inserted: 18, deleted: 4 },
        runs: [
          { tag: "equal", text: "SASE agents share a " },
          { tag: "delete", text: "folder" },
          { tag: "insert", text: "glossary" },
          { tag: "equal", text: " they can query" },
        ],
      },
      { state: "unchanged", title: "Introduction", words: { inserted: 0, deleted: 0 }, runs: [] },
    ],
    unchanged: ["Introduction", "1", "2"],
    ...overrides,
  };
}

function render(plugin) {
  const doc = new Document();
  const container = doc.createElement("div");
  H.cabinetSnapshotsBuildBody(plugin, { path: NOTE, container });
  return { doc, container };
}

function rows(container) {
  return container.querySelectorAll("[data-snapshot-id]");
}

function chips(container) {
  return container.querySelectorAll("[data-snapshot-chip]");
}

function modalFor(plugin, data, versionId) {
  const doc = new Document();
  const modal = new H.ProseSnapshotVersionModal(plugin.app, { plugin, path: NOTE, data, versionId });
  modal.contentEl = doc.createElement("div");
  modal.modalEl = doc.createElement("div");
  modal.modalEl.style = {};
  modal.open = () => modal.onOpen();
  modal.close = () => {
    modal.closed = true;
    modal.onClose();
  };
  plugin.proseSnapshotVersionModal = modal;
  modal.open();
  return { modal, doc };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("Snapshots is rank 5, closed by default, and keeps Outline rung one", () => {
  reset();
  assert.equal(H.CABINET_SNAPSHOTS_KIND, "snapshots");
  assert.deepEqual(H.PROPERTY_CARD_CABINET_KINDS.snapshots, {
    noun: "Snapshots", role: "content", rank: 5, defaultOpen: false,
  });
  assert.equal(H.propertyCardCabinetDefaultOpen("snapshots", { species: "prose" }), false);
  assert.deepEqual(H.propertyCardCabinetNumbering(["outline"]), [{ kind: "outline", number: 1 }]);
  assert.deepEqual(H.propertyCardCabinetNumbering(["outline", "snapshots"]), [
    { kind: "snapshots", number: 2 }, { kind: "outline", number: 1 },
  ]);
  assert.deepEqual(H.propertyCardCabinetNumbering(["outline", "snapshots", "beats", "prose"]), [
    { kind: "snapshots", number: 4 }, { kind: "prose", number: 3 },
    { kind: "beats", number: 2 }, { kind: "outline", number: 1 },
  ]);
});

test("on every card type, history appearing numbers Snapshots on top and moves no existing key", () => {
  reset();
  const cards = {
    prose: ["prose", "beats", "outline"],
    album: ["schema"],
    track: ["tracks", "outline"],
    record: ["links"],
    project: ["areas", "projects", "notebooks", "albums", "prose"],
    area: ["areas", "projects", "notebooks", "albums", "prose"],
    notebook: [],
  };
  for (const [species, extras] of Object.entries(cards)) {
    const before = H.propertyCardCabinetNumbering(extras);
    const after = H.propertyCardCabinetNumbering([...extras, "snapshots"]);
    assert.deepEqual(H.propertyCardCabinetOrder([...extras, "snapshots", "properties"])[0], "snapshots", `${species}: Snapshots is first`);
    assert.deepEqual(after[0], { kind: "snapshots", number: extras.length + 1 }, `${species}: Snapshots takes the top number`);
    assert.deepEqual(after.slice(1), before, `${species}: every other cabinet keeps its number`);
  }
});

test("snapshots config accepts an open_up_to count for Prose cards", () => {
  reset();
  const options = {
    Platform: { isDesktopApp: true },
    configPath: "/tmp/snapshots-defaults/config.yml",
    parseYaml: () => ({ cabinets: { prose: { snapshots: { open_up_to: 3 } } } }),
    fsModule: { statSync: () => ({ mtimeMs: 1, size: 1 }), readFileSync: () => "x", existsSync: () => true },
  };
  assert.equal(H.propertyCardCabinetConfiguredOpen("prose", "snapshots", { ...options, count: 3 }), true);
  assert.equal(H.propertyCardCabinetConfiguredOpen("prose", "snapshots", { ...options, count: 4 }), false);
});

test("only a ready prose API plan with a valid, nonempty history mounts the cabinet", () => {
  reset();
  const invalid = [
    null,
    { versions: [version(1)] },
    { live: { changed: true }, versions: [{}] },
    { live: { changed: true }, versions: [{ ...version(1), text: "lost" }] },
    { live: { changed: true }, versions: [{ ...version(1), readings: [{ path: "../outside.md" }] }] },
    { live: { changed: true }, versions: [version(1), version(1)] },
  ];
  for (const snapshots of invalid) {
    const { plugin } = makePlugin(snapshots);
    assert.equal(H.cabinetSnapshotsApplies(plugin, { species: "prose", path: NOTE }), null);
  }
  const { plugin } = makePlugin(history(1));
  assert.equal(H.cabinetSnapshotsApplies(plugin, { species: "area", path: NOTE }), null);
  assert.equal(H.cabinetSnapshotsApplies(plugin, { species: "prose", path: NOTE }).count, 1);
  plugin.proseNoteCardSnapshot = () => ({ status: "refused", snapshots: history(1) });
  assert.equal(H.cabinetSnapshotsApplies(plugin, { species: "prose", path: NOTE }), null);
});

test("one, five, six, and fifty versions show five rows before Show older", () => {
  for (const count of [1, 5, 6, 50]) {
    reset();
    const { plugin } = makePlugin(history(count));
    const { container } = render(plugin);
    assert.equal(rows(container).length, Math.min(count, 5), `${count} versions`);
    assert.equal(container.classList.contains("bob-prose-snapshots-body"), true);
    const older = container.querySelector(".bob-prose-snapshot-show-older");
    assert.equal(Boolean(older), count > 5);
    if (older) {
      assert.equal(older.textContent, `Show older (${count - 5})`);
      older.click();
      assert.equal(rows(container).length, count);
    }
  }
});

test("each reading chip reflects cached reference metadata and opens the reference", () => {
  reset();
  const data = {
    live: { changed: false, words_delta: null },
    versions: [
      version(1, { mode: "markdown_only", readings: [] }),
      version(2, { readings: [{ path: "ref/to-read.md" }] }),
      version(3, { readings: [{ path: "ref/reading.md" }] }),
      version(4, { readings: [{ path: "ref/read.md" }] }),
      version(5, { text: "not_kept", reference: "ref/not-kept.md", readings: [] }),
      version(6, { text: "damaged", readings: [] }),
    ],
  };
  const { plugin, opened } = makePlugin(data, { refs: {
    "ref/to-read.md": { frontmatter: { status: "ready" } },
    "ref/reading.md": { frontmatter: { status: "wip" } },
    "ref/read.md": { frontmatter: { status: "read", highlights_count: 9 } },
    "ref/not-kept.md": { frontmatter: { status: "read" } },
  } });
  const { doc, container } = render(plugin);
  container.querySelector(".bob-prose-snapshot-show-older").click();
  const byId = new Map(chips(container).map((chip) => [chip.getAttribute("data-snapshot-chip"), chip]));
  assert.equal(byId.get(data.versions[0].id).textContent, "md only");
  assert.equal(byId.get(data.versions[1].id).textContent, "○ to read");
  assert.equal(byId.get(data.versions[2].id).textContent, "◐ reading");
  assert.equal(byId.get(data.versions[3].id).textContent, "✓ 9 notes");
  assert.equal(byId.get(data.versions[4].id).textContent, "text not kept");
  assert.equal(byId.get(data.versions[5].id).textContent, "damaged");
  byId.get(data.versions[3].id).click();
  assert.deepEqual(opened, ["ref/read.md"]);
  rows(container).find((row) => row.getAttribute("data-snapshot-id") === data.versions[4].id).click();
  assert.deepEqual(opened, ["ref/read.md", "ref/not-kept.md"], "a row without saved text opens its reference");
  assert.ok(doc.created > 0);
});

test("the sheet fetches verified Markdown, renders it, copies exact bytes, and steps versions", async () => {
  reset();
  const data = history(3);
  const first = data.versions[0];
  const second = data.versions[1];
  const third = data.versions[2];
  const markdown = `# ${third.id}\r\n\r\nSaved bytes: 🧠\r\n`;
  const { plugin, printCalls } = makePlugin(data, { texts: {
    [first.id]: `# ${first.id}\n`,
    [second.id]: `# ${second.id}\n`,
    [third.id]: markdown,
  } });
  const { modal, doc } = modalFor(plugin, H.cabinetSnapshotsDecode(data), third.id);
  await settle();
  assert.deepEqual(printCalls[0], [NOTE, third.id]);
  assert.equal(modal.snapshotText, markdown);
  assert.equal(modal.snapshotBodyEl.textContent, markdown, "the fallback reader retains the exact saved source");
  assert.equal(modal.snapshotCopyButton.disabled, false);

  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const copied = [];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { clipboard: { writeText: async (text) => copied.push(text) } } });
  try {
    assert.equal(await modal.snapshotCopyMarkdown(), true);
    assert.deepEqual(copied, [markdown]);
  } finally {
    if (previous) Object.defineProperty(globalThis, "navigator", previous);
    else delete globalThis.navigator;
  }

  modal.snapshotHandleKeydown({ key: "[", target: modal.contentEl, preventDefault() {} });
  await settle();
  assert.equal(modal.snapshotCurrentVersion().id, second.id);
  assert.deepEqual(printCalls[1], [NOTE, second.id]);
  modal.snapshotHandleKeydown({ key: "]", target: modal.contentEl, preventDefault() {} });
  await settle();
  assert.equal(modal.snapshotCurrentVersion().id, third.id);
  assert.equal(doc.created > 0, true);
  modal.snapshotHandleKeydown({ key: "q", target: modal.contentEl, preventDefault() {}, stopPropagation() {} });
  assert.equal(modal.closed, true);
  assert.equal(plugin.proseSnapshotVersionModal, null);
});

test("the latest drift names equal word counts as edited and malformed or non-Prose notes stay absent", () => {
  reset();
  const data = history(1, { live: { changed: true, words_delta: 0 } });
  const { plugin } = makePlugin(data);
  assert.match(H.cabinetSnapshotsSummary(H.cabinetSnapshotsDecode(data)), /edited$/);
  assert.equal(H.cabinetSnapshotsApplies(plugin, { species: "ref", path: NOTE }), null);
  assert.equal(H.cabinetSnapshotsPath("../escape.md"), "");
});

test("Changes since sends the live buffer and Changes in compares the previous version", async () => {
  reset();
  const data = history(3);
  const report = diffReport();
  const { plugin, diffCalls, printCalls } = makePlugin(data, {
    liveText: "unsaved glossary words",
    texts: { [data.versions[2].id]: "# v3\n" },
    diffs: report,
  });
  const { modal } = modalFor(plugin, H.cabinetSnapshotsDecode(data), data.versions[2].id);
  await settle();
  assert.equal(modal.contentEl.querySelector('[data-snapshot-view="since"]').textContent, "Changes since");
  assert.equal(modal.contentEl.querySelector('[data-snapshot-view="in"]').textContent, "Changes in");
  modal.snapshotHandleKeydown({ key: "Tab", target: modal.contentEl, preventDefault() {} });
  await settle();
  assert.equal(modal.snapshotView, "since");
  assert.deepEqual(diffCalls[0], [NOTE, { from: data.versions[2].id, stdin: "unsaved glossary words" }]);
  assert.match(modal.snapshotBodyEl.textContent, /glossary/);
  assert.equal(modal.snapshotBodyEl.querySelector("del").textContent, "folder");
  assert.equal(modal.snapshotBodyEl.querySelector("ins").textContent, "glossary");
  assert.match(modal.snapshotBodyEl.textContent, /Unchanged: Introduction · 1 · 2/);
  modal.snapshotHandleKeydown({ key: "Tab", target: modal.contentEl, preventDefault() {} });
  await settle();
  assert.equal(modal.snapshotView, "in");
  assert.deepEqual(diffCalls[1], [NOTE, { from: data.versions[1].id, to: data.versions[2].id }]);
  assert.equal(printCalls.length, 1, "Copy Markdown still loaded the saved text on open");
});

test("the first version, a neighbour without text, and no edits are one sentence each", async () => {
  reset();
  const data = {
    live: { changed: true, words_delta: 1 },
    versions: [
      version(1, { text: "not_kept", readings: [{ path: "ref/v1.md" }] }),
      version(2),
      version(3),
    ],
  };
  const empty = diffReport({
    sections: [{ state: "unchanged", title: "Body", words: { inserted: 0, deleted: 0 }, runs: [] }],
    unchanged: ["Body"],
  });
  const { plugin } = makePlugin(data, { diffs: empty, texts: { [data.versions[1].id]: "# v2\n", [data.versions[2].id]: "# v3\n" } });
  const firstKept = modalFor(plugin, H.cabinetSnapshotsDecode(data), data.versions[1].id);
  await settle();
  firstKept.modal.snapshotSetView("in");
  await settle();
  assert.equal(firstKept.modal.snapshotStatusEl.textContent, "The previous version's text was not kept.");

  const newest = modalFor(plugin, H.cabinetSnapshotsDecode(data), data.versions[2].id);
  await settle();
  newest.modal.snapshotSetView("since");
  await settle();
  assert.equal(newest.modal.snapshotBodyEl.querySelector(".bob-prose-snapshot-diff-empty").textContent, "No changes since this version.");
  newest.modal.snapshotSetView("in");
  await settle();
  assert.equal(newest.modal.snapshotBodyEl.querySelector(".bob-prose-snapshot-diff-empty").textContent, "No changes in this version.");

  const only = {
    live: { changed: false, words_delta: null },
    versions: [version(1)],
  };
  const first = modalFor(
    makePlugin(only, { diffs: empty, texts: { [only.versions[0].id]: "# v1\n" } }).plugin,
    H.cabinetSnapshotsDecode(only),
    only.versions[0].id,
  );
  await settle();
  first.modal.snapshotSetView("in");
  await settle();
  assert.equal(first.modal.snapshotStatusEl.textContent, "This is the first version.");
});

test("a damaged neighbour is a sentence and an old Bob Prose hides the change views", async () => {
  reset();
  const data = {
    live: { changed: true, words_delta: 1 },
    versions: [version(1, { text: "damaged" }), version(2)],
  };
  const { plugin } = makePlugin(data, { diffs: diffReport(), texts: { [data.versions[1].id]: "# v2\n" } });
  const { modal } = modalFor(plugin, H.cabinetSnapshotsDecode(data), data.versions[1].id);
  await settle();
  modal.snapshotSetView("in");
  await settle();
  assert.equal(modal.snapshotStatusEl.textContent, "The previous version's saved text is damaged.");

  const old = makePlugin(history(1), { withDiff: false, texts: { [history(1).versions[0].id]: "# v1\n" } });
  const sheet = modalFor(old.plugin, H.cabinetSnapshotsDecode(history(1)), history(1).versions[0].id);
  await settle();
  assert.equal(sheet.modal.contentEl.querySelector('[data-snapshot-view="since"]').getAttribute("hidden"), "hidden");
  assert.equal(sheet.modal.snapshotAvailableViews().join(","), "full");
});

test("diff CSS marks inserts and deletes without relying on color", () => {
  reset();
  const css = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "plugins", "bob-ledger-tools", "styles.css"), "utf8");
  const del = css.match(/\.bob-prose-snapshot-diff-del \{[\s\S]*?\}/)[0];
  const ins = css.match(/\.bob-prose-snapshot-diff-ins \{[\s\S]*?\}/)[0];
  const active = css.match(/\.bob-prose-snapshot-sheet-controls button\.is-active \{[\s\S]*?\}/)[0];
  assert.match(del, /text-decoration:\s*line-through/);
  assert.match(ins, /font-weight:\s*700/);
  assert.match(ins, /text-decoration:\s*underline/);
  assert.match(active, /font-weight:\s*700/);
  assert.match(css, /@media \(forced-colors: active\)[\s\S]*bob-prose-snapshot-diff-del[\s\S]*line-through/);
});

test("metadata changes on a referenced reading copy repaint the mounted cabinet", () => {
  reset();
  const data = history(1);
  const { plugin, calls } = makePlugin(data);
  let changed = null;
  plugin.app.metadataCache.on = (event, callback) => {
    assert.equal(event, "changed");
    changed = callback;
    return { event };
  };
  plugin.registerEvent = (ref) => ref;
  assert.equal(plugin.setupCabinetSnapshots(), true);
  assert.equal(H.cabinetSnapshotsApplies(plugin, { species: "prose", path: NOTE }).count, 1);
  changed({ path: "ref/post-1.md" });
  assert.equal(calls.snapshotRefreshes, 1);
  assert.equal(plugin.teardownCabinetSnapshots(), true);
  assert.equal(H.propertyCardCabinetProviderFor("snapshots"), null);
  reset();
});

// ---- Every eligible card: the SnapshotService's `snapshots_v1` subjects ----

const ALBUM = "blog.md";
const CLOSE = "blog/tracks/section/close";
const V1 = "ref:ref/notes/blog_album_261208.md";
const V2 = "2026-12-14_2102--3b9e00000000";
const V3 = "2026-12-15_0940--8c1d00000000";
const NOW = Date.parse("2026-12-15T11:40:00-05:00");

function albumSubject(overrides = {}) {
  return {
    subject: ALBUM,
    kind: "album",
    created: "2026-10-02T08:11-0400",
    versions: [
      {
        id: V1, ordinal: 1, captured: "2026-12-08T18:20:00-05:00", text: "not_kept",
        readings: [{ path: "ref/notes/blog_album_261208.md", target: "blog", options: [], status: "read" }],
        reference: "ref/notes/blog_album_261208.md",
      },
      {
        id: V2, ordinal: 2, captured: "2026-12-14T21:02:00-0500", mode: "reading", text: "kept", store: "notes",
        measure: { unit: "records", value: 74, delta: 0 },
        members: { added: 0, edited: 3, removed: 0, moved: 0 },
        readings: [{ path: "ref/notes/blog_close_261214.md", target: CLOSE, options: [], status: "read" }],
      },
      {
        id: V3, ordinal: 3, captured: "2026-12-15T09:40:00-0500", label: "before the Close rewrite",
        mode: "markdown_only", text: "kept", store: "notes",
        measure: { unit: "records", value: 76, delta: 2 },
        members: { added: 2, edited: 5, removed: 0, moved: 0 },
        readings: [],
      },
    ],
    live: {
      changed: true,
      measure_delta: 0,
      members: { added: 0, edited: 1, removed: 0, moved: 0 },
      targets: { blog: { changed: true }, [CLOSE]: { changed: false, unchanged_since: V2 } },
    },
    ...overrides,
  };
}

function projectSubject() {
  return {
    subject: "work/ship.md",
    kind: "project",
    versions: [
      {
        id: "2026-12-13_1000--aaaaaaaaaaaa", ordinal: 1, captured: "2026-12-13T10:00:00-0500", mode: "reading",
        text: "kept", store: "notes", measure: { unit: "open_tasks", value: 16 },
        readings: [{ path: "ref/notes/ship_261213.md", target: "work/ship", options: ["closed"], status: "wip" }],
      },
      {
        id: "2026-12-15_0940--bbbbbbbbbbbb", ordinal: 2, captured: "2026-12-15T09:40:00-0500", mode: "reading",
        text: "kept", store: "notes", measure: { unit: "open_tasks", value: 16, delta: 0 }, readings: [],
      },
    ],
    live: { changed: true, measure_delta: -4, targets: { "work/ship": { changed: true } } },
  };
}

function notebookSubject() {
  return {
    subject: "nb/journal.md",
    kind: "notebook",
    versions: [{
      id: "2026-12-15_0940--cccccccccccc", ordinal: 1, captured: "2026-12-15T09:40:00-0500", mode: "reading",
      text: "kept", store: "notes", measure: { unit: "words", value: 900 },
      readings: [{ path: "ref/notes/journal_261215.md", target: "nb/journal", options: [], status: "abandoned" }],
    }],
    live: { changed: true, measure_delta: 12, targets: {} },
  };
}

function serviceReport(subjects) {
  const decoded = H.snapshotServiceDecodeList(JSON.stringify({
    schema_version: 1,
    command: "snapshots.list",
    capabilities: ["snapshots_v1", "snapshot_write_v1", "snapshot_diff_v1"],
    subjects,
  }));
  assert.equal(decoded.ok, true);
  return decoded.report;
}

const SERVICE_FILES = {
  "blog/tracks/section/close.md": { frontmatter: { title: "Close" } },
  "ref/notes/blog_album_261208.md": { frontmatter: { status: "read", comment_count: 73 } },
  "ref/notes/blog_close_261214.md": { frontmatter: { status: "read", comment_count: 31 } },
  "ref/notes/ship_261213.md": { frontmatter: { status: "wip" } },
  "ref/notes/journal_261215.md": {},
};

function makeServicePlugin(subjects = [albumSubject(), projectSubject(), notebookSubject()], files = SERVICE_FILES) {
  const { plugin, calls } = makeBeatsPlugin();
  const cache = new Map(Object.entries(files));
  const opened = [];
  const retries = [];
  const sheets = [];
  plugin.snapshotServiceActive = true;
  plugin.snapshotServiceReport = serviceReport(subjects);
  plugin.proseNoteCardSnapshot = () => null;
  plugin.homeCardOpenPath = (path) => { opened.push(path); return true; };
  plugin.snapshotServiceRetry = async (note, id) => {
    retries.push([note, id]);
    return { ok: true, readingState: "filed" };
  };
  plugin.proseSnapshotSheetEligible = (path) => path === ALBUM;
  plugin.openProseSnapshotSheet = async (options) => { sheets.push(options); return { ok: true }; };
  plugin.app.vault.getAbstractFileByPath = (path) => cache.has(path) ? { path } : null;
  plugin.app.metadataCache.getFileCache = (file) => cache.get(file?.path) || null;
  return { plugin, calls, opened, retries, sheets, cache };
}

function renderCard(plugin, path, species) {
  const doc = new Document();
  const container = doc.createElement("div");
  H.cabinetSnapshotsBuildBody(plugin, { path, species, container });
  return container;
}

function rowTexts(container, id, cls) {
  const row = container.querySelector(`[data-snapshot-row="${id}"]`);
  return row ? row.querySelectorAll(`.${cls}`).map((node) => node.textContent) : null;
}

test("the cabinet mounts on every eligible card with history and nowhere else", () => {
  reset();
  const { plugin } = makeServicePlugin();
  const applies = (path, species) => H.cabinetSnapshotsApplies(plugin, { path, species });
  assert.equal(applies(ALBUM, "album").count, 3);
  assert.equal(applies("work/ship.md", "project").count, 2);
  assert.equal(applies("work/ship.md", "area").count, 2, "an area card reads its own subject");
  assert.equal(applies("nb/journal.md", "notebook").count, 1);
  assert.equal(applies(`${CLOSE}.md`, "track").count, 1, "the Close card lists the one version that printed Close");
  assert.equal(applies("blog/beats/opening.md", "record"), null, "a record never printed has no cabinet");
  assert.equal(applies(ALBUM, "project"), null);
  assert.equal(applies(`${CLOSE}.md`, "album"), null);
  assert.equal(applies("work/ship.md", "ref"), null);
  assert.equal(applies("work/ship.md", ""), null);
  assert.equal(applies("work/other.md", "project"), null);
  plugin.snapshotServiceReport = serviceReport([
    { ...projectSubject(), subject: "drafts/post.md", kind: "prose" },
  ]);
  assert.equal(applies("drafts/post.md", "project"), null, "a prose subject belongs to Bob Prose's own cabinet");
});

test("an older bob, mobile, or no report shows nothing and spawns nothing", () => {
  reset();
  const { plugin, calls } = makeServicePlugin();
  plugin.snapshotServiceReport = null;
  assert.equal(H.cabinetSnapshotsApplies(plugin, { path: ALBUM, species: "album" }), null);
  assert.equal(H.cabinetSnapshotsPaintKey(plugin, ALBUM), "");
  plugin.snapshotServiceReport = serviceReport([albumSubject()]);
  plugin.snapshotServiceUnsupported = true;
  plugin.snapshotServiceReport = { ...plugin.snapshotServiceReport, capabilities: ["snapshots_v1"] };
  assert.equal(H.cabinetSnapshotsApplies(plugin, { path: ALBUM, species: "album" }), null);
  plugin.snapshotServiceActive = false;
  assert.equal(H.cabinetSnapshotsApplies(plugin, { path: ALBUM, species: "album" }), null);
  assert.equal(calls.reports, 0, "no paint read started bob");
});

test("closed headers give the census in each kind's own units", () => {
  reset();
  const { plugin } = makeServicePlugin();
  const data = (path, species) => H.cabinetSnapshotsSubjectData(plugin, path, species);
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, data(ALBUM, "album"), NOW), "v3 · 2h ago · 76 records · 1 edited");
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, data("work/ship.md", "project"), NOW), "v2 · 2h ago · 12 open · 4 fewer");
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, data("nb/journal.md", "notebook"), NOW), "v1 · 2h ago · +12 words");
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, data(`${CLOSE}.md`, "track"), NOW), "album history · Close unchanged since v2");

  const changed = albumSubject();
  changed.live = { ...changed.live, members: { added: 1, edited: 0, removed: 0, moved: 0 }, targets: { [CLOSE]: { changed: true } } };
  plugin.snapshotServiceReport = serviceReport([changed]);
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, data(ALBUM, "album"), NOW), "v3 · 2h ago · 76 records · 1 new");
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, data(`${CLOSE}.md`, "track"), NOW), "album history · Close changed since v3");

  const quiet = albumSubject();
  quiet.live = { changed: false, measure_delta: 0, targets: {} };
  plugin.snapshotServiceReport = serviceReport([quiet]);
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, data(ALBUM, "album"), NOW), "v3 · 2h ago · 76 records");
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, data(`${CLOSE}.md`, "track"), NOW), "album history · Close printed from v2 · 14h ago");
});

test("album rows carry records, member changes, and one chip per printed page", async () => {
  reset();
  const { plugin, opened, retries, sheets } = makeServicePlugin();
  const container = renderCard(plugin, ALBUM, "album");
  assert.deepEqual(container.querySelectorAll("[data-snapshot-id]").map((row) => row.getAttribute("data-snapshot-id")), [V3, V2, V1]);
  assert.deepEqual(rowTexts(container, V3, "bob-prose-snapshot-row-label"), ["before the Close rewrite"]);
  assert.deepEqual(rowTexts(container, V3, "bob-prose-snapshot-row-words"), ["76 records"]);
  assert.deepEqual(rowTexts(container, V3, "bob-prose-snapshot-row-delta"), ["+2 ✎5"]);
  assert.deepEqual(rowTexts(container, V3, "bob-prose-snapshot-row-chip"), ["md only"]);
  assert.deepEqual(rowTexts(container, V2, "bob-prose-snapshot-row-delta"), ["✎3"]);
  assert.deepEqual(rowTexts(container, V2, "bob-prose-snapshot-row-chip"), ["Close ✓ 31 notes"]);
  assert.deepEqual(rowTexts(container, V1, "bob-prose-snapshot-row-state"), ["text not kept"]);
  assert.deepEqual(rowTexts(container, V1, "bob-prose-snapshot-row-chip"), ["Album ✓ 73 notes"]);
  assert.deepEqual(rowTexts(container, V1, "bob-prose-snapshot-row-words"), []);

  container.querySelector(`[data-snapshot-chip="${V2}"]`).click();
  assert.deepEqual(opened, ["ref/notes/blog_close_261214.md"]);
  container.querySelector(`[data-snapshot-id="${V1}"]`).click();
  assert.deepEqual(opened.slice(-1), ["ref/notes/blog_album_261208.md"], "a non-prose row opens its reading copy");

  const action = container.querySelector(`[data-snapshot-action="${V3}:create-reading"]`);
  assert.equal(action.textContent, "Create reading task");
  assert.equal(container.querySelectorAll(".bob-prose-snapshot-row-action").length, 1, "only the md-only row offers one");
  action.click();
  await settle();
  assert.deepEqual(retries, [[ALBUM, V3]]);

  container.querySelector(".bob-prose-snapshot-add").click();
  assert.deepEqual(sheets, [{ path: ALBUM }]);
});

test("a track card lists only the album versions that printed it", () => {
  reset();
  const { plugin, opened } = makeServicePlugin();
  const container = renderCard(plugin, `${CLOSE}.md`, "track");
  assert.deepEqual(container.querySelectorAll("[data-snapshot-id]").map((row) => row.getAttribute("data-snapshot-id")), [V2]);
  assert.equal(container.querySelector(".bob-prose-snapshot-list").getAttribute("aria-label"), "Album versions that printed Close");
  assert.deepEqual(rowTexts(container, V2, "bob-prose-snapshot-row-chip"), ["✓ 31 notes"]);
  assert.deepEqual(rowTexts(container, V2, "bob-prose-snapshot-row-words"), [], "the album's record count is not this page's");
  assert.equal(container.querySelector(".bob-prose-snapshot-row-action"), null);
  assert.equal(container.querySelector(".bob-prose-snapshot-add"), null, "＋ Snapshot waits for the sheet to accept this page");
  container.querySelector(`[data-snapshot-chip="${V2}"]`).click();
  assert.deepEqual(opened, ["ref/notes/blog_close_261214.md"], "the chip opens the reading copy");
  container.querySelector(`[data-snapshot-id="${V2}"]`).click();
  assert.deepEqual(opened, ["ref/notes/blog_close_261214.md"], "the row opens the version sheet, not the copy");
  const sheet = plugin.proseSnapshotVersionModal;
  assert.ok(sheet instanceof H.NoteSnapshotVersionModal);
  assert.equal(sheet.snapshotPath, `${CLOSE}.md`, "scoped to the Close page");
  assert.equal(sheet.snapshotCurrentVersion().id, V2);
});

test("project, notebook, and print-option chips read live reference status, abandoned included", () => {
  reset();
  const { plugin, cache } = makeServicePlugin();
  const project = renderCard(plugin, "work/ship.md", "project");
  assert.deepEqual(rowTexts(project, "2026-12-13_1000--aaaaaaaaaaaa", "bob-prose-snapshot-row-chip"), ["closed tasks ◐ reading"]);
  assert.deepEqual(rowTexts(project, "2026-12-15_0940--bbbbbbbbbbbb", "bob-prose-snapshot-row-words"), ["16 open"]);
  assert.deepEqual(rowTexts(project, "2026-12-15_0940--bbbbbbbbbbbb", "bob-prose-snapshot-row-chip"), ["no reading copy"]);
  assert.equal(project.querySelector(".bob-prose-snapshot-row-action").textContent, "Retry");

  const notebook = renderCard(plugin, "nb/journal.md", "notebook");
  assert.deepEqual(rowTexts(notebook, "2026-12-15_0940--cccccccccccc", "bob-prose-snapshot-row-chip"), ["⊗ abandoned"],
    "bob's status stands in until Obsidian caches the reference");
  cache.set("ref/notes/journal_261215.md", { frontmatter: { status: "ready" } });
  const reread = renderCard(plugin, "nb/journal.md", "notebook");
  assert.deepEqual(rowTexts(reread, "2026-12-15_0940--cccccccccccc", "bob-prose-snapshot-row-chip"), ["○ to read"]);
  cache.delete("ref/notes/journal_261215.md");
  const missing = renderCard(plugin, "nb/journal.md", "notebook");
  assert.deepEqual(rowTexts(missing, "2026-12-15_0940--cccccccccccc", "bob-prose-snapshot-row-chip"), ["not here yet"]);
});

test("a Prose reading copy marked abandoned reads abandoned, not to read", () => {
  reset();
  const data = { live: { changed: false, words_delta: null }, versions: [version(1, { readings: [{ path: "ref/dropped.md" }] })] };
  const { plugin } = makePlugin(data, { refs: { "ref/dropped.md": { frontmatter: { status: "abandoned" } } } });
  const { container } = render(plugin);
  assert.equal(chips(container)[0].textContent, "⊗ abandoned");
  assert.equal(H.cabinetSnapshotsStatusChip("ref/x.md", "Dropped").label, "⊗ abandoned");
  assert.equal(H.cabinetSnapshotsStatusChip("ref/x.md", "read", null).label, "✓ read");
  assert.equal(H.cabinetSnapshotsStatusChip("ref/x.md", "read", 1).label, "✓ 1 note");
});

test("a printing version shows printing… and offers no second print", () => {
  reset();
  const { plugin } = makeServicePlugin();
  plugin.snapshotServicePrinting = (path) => (path === ALBUM ? [V3] : []);
  const container = renderCard(plugin, ALBUM, "album");
  assert.deepEqual(rowTexts(container, V3, "bob-prose-snapshot-row-chip"), ["printing…"]);
  assert.equal(container.querySelector(".bob-prose-snapshot-row-action"), null);
});

test("each print outcome is one line from bob's answer", () => {
  reset();
  const line = (result) => H.cabinetSnapshotsPrintOutcome(result, "v3").text;
  assert.equal(line({ ok: true, readingState: "filed" }), "v3 ready to read");
  assert.equal(line({ ok: true, readingState: "exists" }), "v3 already has a reading copy");
  assert.equal(line({ ok: true, readingState: "queued" }), "v3 kept · waiting to file");
  assert.equal(line({ ok: true, readingState: "busy" }), "v3 is already printing");
  assert.equal(line({ ok: true, readingState: "failed", reading: { error: { message: "xelatex exited 1" } } }), "v3 · reading copy failed: xelatex exited 1");
  assert.equal(line({ ok: false, message: "Snapshots of every note need a newer bob." }), "v3 · reading copy failed: Snapshots of every note need a newer bob.");
});

test("Show older reveals the rest of a long album history", () => {
  reset();
  const many = albumSubject();
  many.versions = Array.from({ length: 7 }, (_, index) => ({
    id: `2026-12-0${index + 1}_0900--${String(index).repeat(12)}`, ordinal: index + 1,
    captured: `2026-12-0${index + 1}T09:00:00-0500`, mode: "markdown_only", text: "kept", store: "notes",
    measure: { unit: "records", value: 70 + index }, readings: [],
  }));
  const { plugin } = makeServicePlugin([many]);
  const container = renderCard(plugin, ALBUM, "album");
  assert.equal(container.querySelectorAll("[data-snapshot-id]").length, 5);
  const older = container.querySelector(".bob-prose-snapshot-show-older");
  assert.equal(older.textContent, "Show older (2)");
  older.click();
  assert.equal(container.querySelectorAll("[data-snapshot-id]").length, 7);
});

test("paint keys and foot digests change only with a card's own history", () => {
  reset();
  const { plugin } = makeServicePlugin();
  const extra = { footOpen: false, footDigest: "foot", footSpec: {} };
  assert.equal(H.cabinetSnapshotsFoldDigest(plugin, ALBUM, extra), extra, "unregistered: unchanged");
  plugin.cabinetSnapshotsReleases = [];
  assert.equal(H.cabinetSnapshotsFoldDigest(plugin, "blog/beats/opening.md", extra), extra, "no history here: the same object");
  const folded = H.cabinetSnapshotsFoldDigest(plugin, ALBUM, extra);
  assert.notEqual(folded.footDigest, "foot");
  assert.ok(folded.footDigest.startsWith("foot\n"));
  const albumKey = H.cabinetSnapshotsPaintKey(plugin, ALBUM);
  const closeKey = H.cabinetSnapshotsPaintKey(plugin, `${CLOSE}.md`);
  assert.ok(albumKey && closeKey && albumKey !== closeKey);

  const sibling = albumSubject();
  sibling.live = { ...sibling.live, members: { added: 0, edited: 2, removed: 0, moved: 0 } };
  plugin.snapshotServiceReport = serviceReport([sibling, projectSubject(), notebookSubject()]);
  assert.notEqual(H.cabinetSnapshotsPaintKey(plugin, ALBUM), albumKey, "an edited sibling moves the album card");
  assert.equal(H.cabinetSnapshotsPaintKey(plugin, `${CLOSE}.md`), closeKey, "but not the Close card, whose records held");
});

test("on an album card the stack puts Snapshots first and repaints when bob's list moves", () => {
  reset();
  H.propertyCardCabinetProvidersResetForTests();
  const { plugin } = makeServicePlugin();
  plugin.registerEvent = (ref) => ref;
  assert.equal(plugin.setupCabinetSnapshots(), true);
  const doc = new Document();
  const card = doc.createElement("section");
  card.className = "bob-property-card";
  card.setAttribute("data-card-kind", "album");
  const fold = H.propertyCardBuildFoldRow(doc, { kind: "album", path: ALBUM, noun: "Schema", summary: "3 fields", open: false });
  card.appendChild(fold.element);
  const body = doc.createElement("div");
  body.setAttribute("id", fold.bodyId);
  card.appendChild(body);
  const foot = H.propertyCardFootBuildEl(doc, {
    path: ALBUM, disclosureId: "foot-album", open: false,
    inventory: { count: 1, rows: [], groups: [], issues: [] }, stamp: null, handlers: { onToggle: (_path, next) => next },
  });
  card.appendChild(foot.element);
  let repaints = 0;
  const view = { dom: card };
  const stack = H.propertyCardCabinetsAssemble(card, ALBUM, foot.element, {
    plugin, view, component: { register() {} }, keyLive: true, repaint: () => { repaints += 1; return true; },
  });
  const kinds = stack.querySelectorAll("[data-cabinet-kind]").map((panel) => panel.getAttribute("data-cabinet-kind"));
  assert.deepEqual(kinds, ["snapshots", "schema", "properties"]);
  const snapshots = stack.querySelector('[data-cabinet-kind="snapshots"]');
  assert.equal(snapshots.querySelector(".bob-cabinet-keycap").textContent, "-2");
  assert.match(snapshots.textContent, /v3 · .* · 76 records · 1 edited/);

  plugin.snapshotServiceNotify("report");
  assert.equal(repaints, 0, "an unchanged list repaints nothing");
  const next = albumSubject();
  next.live = { changed: false, measure_delta: 0, targets: {} };
  plugin.snapshotServiceReport = serviceReport([next]);
  plugin.snapshotServiceNotify("report");
  assert.equal(repaints, 1, "a changed history repaints its card once");
  plugin.snapshotServiceNotify("report");
  assert.equal(repaints, 1);
  assert.equal(plugin.teardownCabinetSnapshots(), true);
  plugin.snapshotServiceReport = serviceReport([albumSubject()]);
  plugin.snapshotServiceNotify("report");
  assert.equal(repaints, 1, "teardown unsubscribes");
  H.propertyCardCabinetMountsReleasePlugin(plugin);
});

test("bob's real list: the album card and its printed track read the captured report", () => {
  reset();
  const fixture = JSON.parse(require("node:fs").readFileSync(require("node:path").join(__dirname, "fixtures", "snapshots", "reports.json"), "utf8"));
  const decoded = H.snapshotServiceDecodeList(JSON.stringify(fixture.reports.list));
  const { plugin } = makeServicePlugin([], { "eat/tracks/section/what.md": { frontmatter: { title: "What" } } });
  plugin.snapshotServiceReport = decoded.report;
  const album = H.cabinetSnapshotsSubjectData(plugin, "eat.md", "album");
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, album, Date.parse("2026-12-15T10:04:00-0500")), "v1 · 1h ago · 3 records · 1 edited");
  const track = H.cabinetSnapshotsSubjectData(plugin, "eat/tracks/section/what.md", "track");
  assert.equal(H.cabinetSnapshotsCardSummary(plugin, track), "album history · What unchanged since v1");
  const container = renderCard(plugin, "eat.md", "album");
  assert.deepEqual(container.querySelectorAll(".bob-prose-snapshot-row-chip").map((chip) => chip.textContent), ["What not here yet"]);
  assert.equal(H.cabinetSnapshotsSubjectData(plugin, "notes/host.md", "notebook").versions.length, 2);
});
