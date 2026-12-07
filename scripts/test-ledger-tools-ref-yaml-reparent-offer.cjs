// Guarded YAML parent offer (yaml-reparent-offer phase of
// plan:202612/ref_reparent_obsidian_gestures.md): exact parent-span capture
// and restore, explicit Done offer, Esc/q/Ctrl+[ put-back, and the
// capability/refusal/partial-apply outcomes.
const assert = require("node:assert/strict");
const test = require("node:test");
const Module = require("node:module");

const { ModalStub, pressKey } = require("./modal-harness.cjs");

const notices = [];
class RecordingNotice {
  constructor(message) {
    notices.push(String(message));
  }
}

const originalLoad = Module._load;
Module._load = function loadWithStubs(request, parent, isMain) {
  if (request === "obsidian") return {
    MarkdownRenderChild: class { constructor(el) { this.containerEl = el; } },
    Modal: ModalStub,
    Notice: RecordingNotice,
    Plugin: class {},
    Platform: { isDesktopApp: true },
    normalizePath: (value) => value,
  };
  if (request === "@codemirror/state") return { Prec: { highest: (value) => value } };
  if (request === "@codemirror/view") return {};
  return originalLoad.call(this, request, parent, isMain);
};
const LedgerToolsPlugin = require("../plugins/bob-ledger-tools/main.js");
const { helpers: H } = LedgerToolsPlugin;
Module._load = originalLoad;

async function flush(rounds = 16) {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function collectText(node) {
  if (!node) return "";
  const own = node.textContent || "";
  const kids = Array.isArray(node.children) ? node.children.map(collectText).join("") : "";
  return `${own}${kids}`;
}

function findByClass(node, name) {
  if (!node) return null;
  if (Array.isArray(node.classes) && node.classes.includes(name)) return node;
  for (const kid of node.children || []) {
    const found = findByClass(kid, name);
    if (found) return found;
  }
  return null;
}

function noteSource(overrides = {}) {
  const parent = Object.prototype.hasOwnProperty.call(overrides, "parent")
    ? overrides.parent
    : 'parent: "[[reading]]"';
  const extra = overrides.extra || 'title: Attention';
  const ending = overrides.crlf ? "\r\n" : "\n";
  const lines = ["---", 'type: "[[ref]]"', extra];
  if (parent !== null) {
    if (Array.isArray(parent)) lines.push(...parent);
    else lines.push(parent);
  }
  lines.push("---", overrides.body || "body");
  return lines.join(ending) + (overrides.trailing === false ? "" : ending);
}

function ownedReport(overrides = {}) {
  return {
    schema_version: 1,
    ok: true,
    path: "ref/papers/attention.md",
    note_kind: "reference",
    capabilities: ["props_v1", "props_ref_contract_v1", "props_ref_reparent_v1"],
    fingerprint: "sha256:ref",
    frontmatter: { state: "ok", start_line: 1, end_line: 5 },
    contract: { settings: [{ id: "parent", action: "ref_reparent" }] },
    properties: [
      {
        key: "parent",
        line: 3,
        value: "[[reading]]",
        kind: "text",
        role: "derived",
        owner: "reading task",
        reason: "Projected from where the reading task lives; move the task.",
        editor: null,
      },
    ],
    ...overrides,
  };
}

function makeVault(files) {
  const vaultFiles = new Map(Object.entries(files));
  return {
    files: vaultFiles,
    getAbstractFileByPath: (path) => (vaultFiles.has(path) ? { path } : null),
    read: async (file) => vaultFiles.get(file && file.path) ?? null,
    modify: async (file, text) => { vaultFiles.set(file.path, text); },
  };
}

function makePlugin({ source, changed, availability, applyImpl } = {}) {
  const path = "ref/papers/attention.md";
  const original = source || noteSource();
  const live = changed || original;
  const vault = makeVault({ [path]: live });
  const leaf = {
    view: {
      file: { path },
      editor: { getValue: () => live, setValue(next) { this._value = next; }, focus() {} },
      containerEl: null,
    },
  };
  const plugin = Object.create(LedgerToolsPlugin.prototype);
  plugin.app = {
    vault,
    metadataCache: {
      getFileCache: () => ({ frontmatter: { type: "[[ref]]", parent: "[[reading]]" } }),
    },
    workspace: {
      activeLeaf: leaf,
      leaves: [leaf],
      getLeavesOfType: () => [leaf],
      getMostRecentLeaf: () => leaf,
      setActiveLeaf: () => {},
    },
  };
  plugin.refReparentAvailability = () => availability || { available: true, status: "confirmed", message: "", key: "k" };
  plugin.apiRefReparent = applyImpl || (async () => ({
    ok: true, status: "applied", refresh: true, nothingWritten: false, message: "Attention now lives under sase_blog.",
  }));
  plugin.refReparentApi = () => ({
    describe: (result) => ({ toast: (result && result.message) || "", tone: "info", headline: "", lines: [], refresh: Boolean(result && result.refresh) }),
  });
  plugin.refYamlOfferSeq = 0;
  plugin.refYamlOfferActive = null;
  return { plugin, path, original, live, vault, leaf };
}

test("parent span captures quoting, comments, lists, absence, duplicates, and CRLF", () => {
  const quoted = H.refYamlParentSpan(noteSource({ parent: 'parent: "[[reading]]" # keep' }));
  assert.equal(quoted.state, "scalar");
  assert.equal(quoted.route, "reading");
  assert.match(quoted.raw, /parent: "\[\[reading\]\]" # keep/);
  assert.match(quoted.comment, /# keep/);

  const wiki = H.refYamlParentSpan(noteSource({ parent: "parent: [[sase_blog|Blog]]" }));
  assert.equal(wiki.route, "sase_blog");

  const absent = H.refYamlParentSpan(noteSource({ parent: null }));
  assert.equal(absent.state, "absent");
  assert.equal(absent.raw, "");
  assert.ok(absent.start >= 0);

  const list = H.refYamlParentSpan(noteSource({ parent: ["parent:", "  - [[reading]]", "  - [[inbox]]"] }));
  assert.equal(list.state, "list");
  assert.match(list.raw, /parent:\n {2}- \[\[reading\]\]\n {2}- \[\[inbox\]\]/);

  const dup = H.refYamlParentSpan(noteSource({ parent: ["parent: a", "parent: b"] }));
  assert.equal(dup.state, "duplicate");
  assert.equal(dup.count, 2);

  const crlf = H.refYamlParentSpan(noteSource({ parent: 'parent: "[[reading]]"', crlf: true }));
  assert.equal(crlf.lineEnding, "\r\n");
  assert.ok(crlf.raw.endsWith("\r\n"));

  const malformed = H.refYamlParentSpan("---\nparent: \"unclosed\n---\n");
  assert.equal(malformed.state, "malformed");
});

test("capture requires positive task ownership on a library ref", () => {
  const source = noteSource();
  const owned = H.refYamlCaptureParentBaseline({
    path: "ref/papers/attention.md",
    source,
    report: ownedReport(),
    frontmatter: { type: "[[ref]]", parent: "[[reading]]" },
  });
  assert.ok(owned);
  assert.equal(owned.notePath, "ref/papers/attention.md");
  assert.equal(owned.span.route, "reading");

  assert.equal(H.refYamlCaptureParentBaseline({
    path: "notes/groceries.md",
    source,
    report: ownedReport({ path: "notes/groceries.md", note_kind: "note" }),
    frontmatter: { type: "[[ref]]" },
  }), null, "non-library paths never capture");

  assert.equal(H.refYamlCaptureParentBaseline({
    path: "ref/papers/attention.md",
    source,
    report: ownedReport({ properties: [{ key: "parent", role: "loose", owner: "props" }], contract: { settings: [] } }),
    frontmatter: { type: "[[ref]]" },
  }), null, "frontmatter-owned parent never captures");

  assert.equal(H.refYamlCaptureParentBaseline({
    path: "ref/papers/attention.md",
    source,
    report: null,
    frontmatter: { type: "[[ref]]" },
  }), null, "a missing report never infers consent");
});

test("offer decide covers unchanged, valid, invalid, list, duplicate, and unavailable parents", () => {
  const baseline = H.refYamlCaptureParentBaseline({
    path: "ref/papers/attention.md",
    source: noteSource(),
    report: ownedReport(),
    frontmatter: { type: "[[ref]]" },
  });
  const available = { available: true, status: "confirmed", message: "" };
  assert.equal(H.refYamlOfferDecide({ baseline, source: noteSource(), availability: available }).kind, "none");

  const offer = H.refYamlOfferDecide({
    baseline,
    source: noteSource({ parent: 'parent: "[[sase_blog]]"' }),
    availability: available,
  });
  assert.equal(offer.kind, "offer");
  assert.equal(offer.executable, true);
  assert.equal(offer.route, "sase_blog");
  assert.match(offer.prompt, /sase_blog/);
  assert.match(offer.hint, /Esc put back/);

  const invalid = H.refYamlOfferDecide({
    baseline,
    source: noteSource({ parent: "parent: not a home" }),
    availability: available,
  });
  assert.equal(invalid.kind, "put-back");
  assert.equal(invalid.executable, false);

  const listed = H.refYamlOfferDecide({
    baseline,
    source: noteSource({ parent: ["parent:", "  - [[sase_blog]]"] }),
    availability: available,
  });
  assert.equal(listed.kind, "put-back");
  assert.match(listed.reason, /list/i);

  const dup = H.refYamlOfferDecide({
    baseline,
    source: noteSource({ parent: ["parent: a", "parent: b"] }),
    availability: available,
  });
  assert.equal(dup.kind, "put-back");
  assert.match(dup.reason, /Duplicate/);

  const unavailable = H.refYamlOfferDecide({
    baseline,
    source: noteSource({ parent: 'parent: "[[sase_blog]]"' }),
    availability: { available: false, message: "Update bob to change where a reference lives." },
  });
  assert.equal(unavailable.kind, "put-back");
  assert.match(unavailable.reason, /Update bob|reverted|Ctrl\+Shift\+M/);
});

test("restore replaces only the parent span and refuses a stale preimage", () => {
  const original = noteSource({ extra: "title: Attention" });
  const changed = noteSource({ extra: "title: Attention edited", parent: 'parent: "[[sase_blog]]"' });
  const origSpan = H.refYamlParentSpan(original);
  const changedSpan = H.refYamlParentSpan(changed);
  const restored = H.refYamlRestoreParentSpan(changed, origSpan, changedSpan);
  assert.equal(restored.ok, true);
  assert.equal(restored.changed, true);
  assert.match(restored.content, /title: Attention edited/);
  assert.match(restored.content, /parent: "\[\[reading\]\]"/);
  assert.doesNotMatch(restored.content, /sase_blog/);

  const stale = H.refYamlRestoreParentSpan(noteSource({ parent: 'parent: "[[inbox]]"' }), origSpan, changedSpan);
  assert.equal(stale.ok, false);
  assert.equal(stale.reason, "stale");

  const absentOriginal = H.refYamlParentSpan(noteSource({ parent: null }));
  const added = noteSource({ extra: "title: Attention", parent: 'parent: "[[sase_blog]]"' });
  const removed = H.refYamlRestoreParentSpan(added, absentOriginal, H.refYamlParentSpan(added));
  assert.equal(removed.ok, true);
  assert.doesNotMatch(removed.content, /^parent:/m);

  const crlfOriginal = noteSource({ crlf: true });
  const crlfChanged = noteSource({ parent: 'parent: "[[sase_blog]]"', crlf: true });
  const crlfRestored = H.refYamlRestoreParentSpan(
    crlfChanged,
    H.refYamlParentSpan(crlfOriginal),
    H.refYamlParentSpan(crlfChanged),
  );
  assert.equal(crlfRestored.ok, true);
  assert.ok(crlfRestored.content.includes("\r\n"));
  assert.match(crlfRestored.content, /parent: "\[\[reading\]\]"/);
});

test("Done offer Enter moves and never YAML-rolls an applied result", async () => {
  notices.length = 0;
  const original = noteSource();
  const changed = noteSource({ extra: "title: Attention edited", parent: 'parent: "[[sase_blog]]"' });
  const applies = [];
  const { plugin, path, leaf } = makePlugin({
    source: original,
    changed,
    applyImpl: async (notePath, route) => {
      applies.push([notePath, route]);
      return {
        ok: false, status: "sync_failed", refresh: true, nothingWritten: false,
        message: "Moved, but vault sync failed.",
      };
    },
  });
  const record = {
    notePath: path,
    parentBaseline: H.refYamlCaptureParentBaseline({
      path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
    }),
  };
  const pending = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
  await flush();
  const modal = plugin.refYamlOfferActive;
  assert.ok(modal && modal.offerOpen);
  assert.match(collectText(modal.contentEl), /sase_blog/);
  assert.equal(findByClass(modal.contentEl, "mod-cta")?.focused, true, "Enter targets the explicit Move action");
  pressKey(modal, "Enter");
  const result = await pending;
  assert.equal(result.action, "moved");
  assert.equal(result.handled, true);
  assert.deepEqual(applies, [[path, "sase_blog"]]);
  assert.equal(plugin.app.vault.files.get(path), changed, "an applied move is never YAML-rolled");
});

test("Esc, q, and Ctrl+[ each restore only the original parent span", async () => {
  const original = noteSource({ extra: "title: Attention" });
  const changed = noteSource({ extra: "title: Attention edited", parent: 'parent: "[[sase_blog]]"' });
  for (const [label, fire] of [
    ["Escape", (modal) => pressKey(modal, "Escape")],
    ["q", (modal) => pressKey(modal, "q")],
    ["Ctrl+[", (modal) => pressKey(modal, "[", { ctrlKey: true, code: "BracketLeft" })],
  ]) {
    const { plugin, path, leaf, vault } = makePlugin({ source: original, changed });
    const record = {
      notePath: path,
      parentBaseline: H.refYamlCaptureParentBaseline({
        path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
      }),
    };
    const pending = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
    await flush();
    const modal = plugin.refYamlOfferActive;
    fire(modal);
    const result = await pending;
    assert.equal(result.action, "put-back", label);
    assert.equal(result.ok, true, label);
    const after = vault.files.get(path);
    assert.match(after, /title: Attention edited/, label);
    assert.match(after, /parent: "\[\[reading\]\]"/, label);
    assert.doesNotMatch(after, /sase_blog/, label);
  }
});

test("a CLI refusal keeps the offer open; put-back still works", async () => {
  const original = noteSource();
  const changed = noteSource({ parent: 'parent: "[[sase_blog]]"' });
  const { plugin, path, leaf, vault } = makePlugin({
    source: original,
    changed,
    applyImpl: async () => ({
      ok: false, status: "refused", refresh: false, nothingWritten: true,
      message: "sase_blog is not a residence.",
    }),
  });
  const record = {
    notePath: path,
    parentBaseline: H.refYamlCaptureParentBaseline({
      path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
    }),
  };
  const pending = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
  await flush();
  const modal = plugin.refYamlOfferActive;
  pressKey(modal, "Enter");
  await flush();
  assert.equal(modal.offerOpen, true, "refusal does not dismiss");
  assert.match(collectText(modal.contentEl), /refused|residence|put back/i);
  pressKey(modal, "Escape");
  const result = await pending;
  assert.equal(result.action, "put-back");
  assert.match(vault.files.get(path), /parent: "\[\[reading\]\]"/);
});

test("unavailable capability is put-back-only with the reading-task mover guidance", async () => {
  const original = noteSource();
  const changed = noteSource({ parent: 'parent: "[[sase_blog]]"' });
  const { plugin, path, leaf } = makePlugin({
    source: original,
    changed,
    availability: { available: false, status: "absent", message: H.refReparentPickerFallbackNotice() },
  });
  const record = {
    notePath: path,
    parentBaseline: H.refYamlCaptureParentBaseline({
      path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
    }),
  };
  const pending = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
  await flush();
  const modal = plugin.refYamlOfferActive;
  assert.match(collectText(modal.contentEl), /Ctrl\+Shift\+M|reverted|reading task/);
  assert.equal(modal.session.decision.executable, false);
  pressKey(modal, "Escape");
  const result = await pending;
  assert.equal(result.action, "put-back");
});

test("a conflicting unsaved editor refuses put-back instead of a blind replace", async () => {
  const original = noteSource();
  const changed = noteSource({ parent: 'parent: "[[sase_blog]]"' });
  const { plugin, path, leaf } = makePlugin({ source: original, changed });
  leaf.view.editor.getValue = () => noteSource({ extra: "title: dirty", parent: 'parent: "[[sase_blog]]"' });
  const record = {
    notePath: path,
    parentBaseline: H.refYamlCaptureParentBaseline({
      path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
    }),
  };
  const pending = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
  await flush();
  pressKey(plugin.refYamlOfferActive, "Escape");
  const result = await pending;
  assert.equal(result.ok, false);
  assert.equal(result.reason, "conflicting-editor");
  assert.equal(plugin.app.vault.files.get(path), changed, "disk is untouched");
});

test("unload disposes the offer without writing, and a later Done cannot reuse it", async () => {
  const original = noteSource();
  const changed = noteSource({ parent: 'parent: "[[sase_blog]]"' });
  const { plugin, path, leaf } = makePlugin({ source: original, changed });
  const record = {
    notePath: path,
    parentBaseline: H.refYamlCaptureParentBaseline({
      path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
    }),
  };
  const pending = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
  await flush();
  plugin.teardownRefYamlReparentOffer();
  const result = await pending;
  assert.equal(result.reason, "stale-excursion");
  assert.equal(plugin.app.vault.files.get(path), changed, "unload never YAML-puts-back");
});

test("unchanged parent and missing baseline never open the offer", async () => {
  const { plugin, path, leaf, original } = makePlugin();
  const none = await plugin.propertyEditorYamlOfferAfterDone(leaf, {
    notePath: path,
    parentBaseline: H.refYamlCaptureParentBaseline({
      path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
    }),
  }, { source: original });
  assert.deepEqual(none, { handled: false });
  const skipped = await plugin.propertyEditorYamlOfferAfterDone(leaf, { notePath: path }, { source: original });
  assert.deepEqual(skipped, { handled: false });
});

test("first-ever Done opens the offer without seeded lifecycle state", async () => {
  const original = noteSource();
  const changed = noteSource({ parent: 'parent: "[[sase_blog]]"' });
  const { plugin, path, leaf } = makePlugin({ source: original, changed });
  delete plugin.refYamlOfferSeq;
  delete plugin.refYamlOfferActive;
  const record = {
    notePath: path,
    parentBaseline: H.refYamlCaptureParentBaseline({
      path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
    }),
  };
  const pending = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
  await flush();
  const modal = plugin.refYamlOfferActive;
  assert.ok(modal && modal.offerOpen, "real setup opens the modal on first Done");
  pressKey(modal, "Escape");
  const result = await pending;
  assert.equal(result.action, "put-back");
});

test("a deferred apply plus dismissal never restores over the move", async () => {
  const original = noteSource();
  const changed = noteSource({ parent: 'parent: "[[sase_blog]]"' });
  let release = null;
  const { plugin, path, leaf, vault } = makePlugin({
    source: original,
    changed,
    applyImpl: () => new Promise((resolve) => {
      release = () => resolve({ ok: true, status: "applied", refresh: true, nothingWritten: false, message: "moved" });
    }),
  });
  const record = {
    notePath: path,
    parentBaseline: H.refYamlCaptureParentBaseline({
      path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
    }),
  };
  const pending = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
  await flush();
  const modal = plugin.refYamlOfferActive;
  pressKey(modal, "Enter");
  await flush(4);
  pressKey(modal, "Escape");
  await flush(2);
  assert.equal(modal.settled, false, "dismissal during commit never settles as put-back");
  release();
  const result = await pending;
  assert.equal(result.action, "moved");
  assert.match(vault.files.get(path), /sase_blog/, "no stale restore runs over the applied move");
});

test("repeated Done and double Enter share one offer and apply once", async () => {
  const original = noteSource();
  const changed = noteSource({ parent: 'parent: "[[sase_blog]]"' });
  let applies = 0;
  const { plugin, path, leaf } = makePlugin({
    source: original,
    changed,
    applyImpl: async () => {
      applies += 1;
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { ok: true, status: "applied", refresh: true, nothingWritten: false, message: "moved" };
    },
  });
  const record = {
    notePath: path,
    parentBaseline: H.refYamlCaptureParentBaseline({
      path, source: original, report: ownedReport(), frontmatter: { type: "[[ref]]" },
    }),
  };
  const first = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
  await flush();
  const second = plugin.propertyEditorYamlOfferAfterDone(leaf, record, { source: changed });
  assert.equal(second, first, "repeated Done joins the open offer");
  const modal = plugin.refYamlOfferActive;
  pressKey(modal, "Enter");
  pressKey(modal, "Enter");
  const result = await first;
  assert.equal(await second, result);
  assert.equal(result.action, "moved");
  assert.equal(applies, 1, "double Enter applies once");
});
