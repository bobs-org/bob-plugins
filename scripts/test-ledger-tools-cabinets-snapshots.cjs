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
