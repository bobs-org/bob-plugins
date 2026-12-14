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

function makePlugin(snapshots, { refs = {}, texts = {} } = {}) {
  const harness = makeBeatsPlugin();
  const { plugin, calls } = harness;
  const opened = [];
  const printCalls = [];
  const refCache = new Map(Object.entries(refs));
  plugin.proseNoteCardSnapshot = (path) => path === NOTE ? { path, status: "ready", snapshots } : null;
  plugin.proseNoteCardProviderApi = () => ({
    printSnapshot: async (path, id) => {
      printCalls.push([path, id]);
      if (!Object.prototype.hasOwnProperty.call(texts, id)) return { ok: false, code: "missing", message: "Saved text is unavailable." };
      return { ok: true, text: texts[id] };
    },
  });
  plugin.homeCardOpenPath = (path) => { opened.push(path); return true; };
  plugin.scheduleProseNoteCardRefresh = () => { calls.snapshotRefreshes = (calls.snapshotRefreshes || 0) + 1; };
  plugin.app.vault.getAbstractFileByPath = (path) => refCache.has(path) ? { path } : null;
  plugin.app.metadataCache.getFileCache = (file) => refCache.get(file?.path) || null;
  return { plugin, calls, opened, printCalls, refCache };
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

test("Snapshots is rank 58, closed by default, and keeps Outline rung one", () => {
  reset();
  assert.equal(H.CABINET_SNAPSHOTS_KIND, "snapshots");
  assert.deepEqual(H.PROPERTY_CARD_CABINET_KINDS.snapshots, {
    noun: "Snapshots", role: "content", rank: 58, defaultOpen: false,
  });
  assert.equal(H.propertyCardCabinetDefaultOpen("snapshots", { species: "prose" }), false);
  assert.deepEqual(H.propertyCardCabinetNumbering(["outline"]), [{ kind: "outline", number: 1 }]);
  assert.deepEqual(H.propertyCardCabinetNumbering(["outline", "snapshots"]), [
    { kind: "snapshots", number: 2 }, { kind: "outline", number: 1 },
  ]);
  assert.deepEqual(H.propertyCardCabinetNumbering(["outline", "snapshots", "beats", "prose"]), [
    { kind: "prose", number: 4 }, { kind: "beats", number: 3 },
    { kind: "snapshots", number: 2 }, { kind: "outline", number: 1 },
  ]);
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
