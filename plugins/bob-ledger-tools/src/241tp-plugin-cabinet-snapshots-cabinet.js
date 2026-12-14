// Derived Snapshots cabinet. History and drift come from Bob Prose's cached
// API; live reference badges come from Obsidian's metadata cache.
const cabinetSnapshotsExpandedNotes = new Set();

function cabinetSnapshotsOpenReading(plugin, sourcePath, version, event) {
  const info = cabinetSnapshotsChip(plugin, version, sourcePath);
  if (!info.path) return false;
  return cabinetSnapshotsOpenReference(plugin, info.path, sourcePath, event);
}

function cabinetSnapshotsAppendText(doc, parent, tag, cls, text) {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  node.textContent = String(text ?? "");
  parent.appendChild(node);
  return node;
}

function cabinetSnapshotsRowLabel(version) {
  const pieces = [`v${version.ordinal}`, cabinetSnapshotsDateLabel(version.captured)];
  if (version.label) pieces.push(version.label);
  pieces.push(cabinetSnapshotsWordCount(version.words));
  const delta = cabinetSnapshotsDelta(version.words_delta);
  if (delta) pieces.push(delta);
  return pieces.join(" · ");
}

function cabinetSnapshotsBuildRow(plugin, path, data, version, doc, list) {
  const row = doc.createElement("li");
  row.className = "bob-prose-snapshot-row";
  row.setAttribute("data-snapshot-row", version.id);
  const main = cabinetSnapshotsAppendText(doc, row, "button", "bob-prose-snapshot-row-main", "");
  main.type = "button";
  main.setAttribute("data-snapshot-id", version.id);
  main.setAttribute("aria-label", `${version.text === "not_kept" ? "Open reading copy for" : "Open"} ${cabinetSnapshotsRowLabel(version)}`);
  main.title = version.label || cabinetSnapshotsRowLabel(version);
  cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-version", `v${version.ordinal}`);
  cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-date", cabinetSnapshotsDateLabel(version.captured));
  if (version.label) cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-label", version.label);
  cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-words", cabinetSnapshotsWordCount(version.words));
  const delta = cabinetSnapshotsDelta(version.words_delta);
  if (delta) cabinetSnapshotsAppendText(doc, main, "span", "bob-prose-snapshot-row-delta", delta);
  main.addEventListener("click", () => {
    cabinetSnapshotsOpenVersion(plugin, path, data, version);
  });

  const chip = cabinetSnapshotsChip(plugin, version, path);
  const badge = cabinetSnapshotsAppendText(doc, row, chip.path ? "button" : "span", "bob-prose-snapshot-row-chip", chip.label);
  badge.title = chip.title;
  badge.setAttribute("data-snapshot-chip", version.id);
  if (chip.path) {
    badge.type = "button";
    badge.setAttribute("aria-label", `Open reading copy: ${chip.label}`);
    badge.addEventListener("click", (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      cabinetSnapshotsOpenReading(plugin, path, version, event);
    });
  }
  const action = cabinetSnapshotsRowAction(plugin, path, version);
  if (action) {
    const button = cabinetSnapshotsAppendText(doc, row, "button", "bob-prose-snapshot-row-action", action.label);
    button.type = "button";
    button.setAttribute("data-snapshot-action", `${version.id}:${action.kind}`);
    button.title = action.title;
    button.setAttribute("aria-label", action.title);
    button.addEventListener("click", (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      void plugin.proseSnapshotSheetPrint(path, version.id, `v${version.ordinal}`);
    });
  }
  list.appendChild(row);
  return row;
}

function cabinetSnapshotsRender(plugin, path, container) {
  const data = cabinetSnapshotsDataFor(plugin, path);
  if (!data || !container?.ownerDocument) return false;
  cabinetSnapshotsRememberReferences(plugin, path, data);
  const doc = container.ownerDocument;
  container.classList?.add?.("bob-prose-snapshots-body");
  container.empty?.();
  while (!container.empty && container.firstChild) container.removeChild(container.firstChild);
  const list = doc.createElement("ol");
  list.className = "bob-prose-snapshot-list";
  list.setAttribute("aria-label", "Saved prose versions");
  const newestFirst = [...data.versions].sort((left, right) => right.ordinal - left.ordinal);
  const expanded = cabinetSnapshotsExpandedNotes.has(path);
  const visible = expanded ? newestFirst : newestFirst.slice(0, CABINET_SNAPSHOTS_VISIBLE_LIMIT);
  for (const version of visible) cabinetSnapshotsBuildRow(plugin, path, data, version, doc, list);
  container.appendChild(list);

  const foot = doc.createElement("div");
  foot.className = "bob-prose-snapshot-foot";
  if (typeof plugin.openProseSnapshotSheet === "function" && plugin.proseSnapshotProviderApi?.()) {
    const add = cabinetSnapshotsAppendText(doc, foot, "button", "bob-prose-snapshot-add", "＋ Snapshot");
    add.type = "button";
    add.setAttribute("aria-label", "Take a snapshot of this prose note");
    add.addEventListener("click", (event) => {
      event.preventDefault?.();
      event.stopPropagation?.();
      void plugin.openProseSnapshotSheet({ path });
    });
  }
  const olderCount = newestFirst.length - visible.length;
  if (olderCount > 0) {
    const more = cabinetSnapshotsAppendText(doc, foot, "button", "bob-prose-snapshot-show-older", `Show older (${olderCount})`);
    more.type = "button";
    more.setAttribute("aria-label", `Show ${olderCount} older versions`);
    more.addEventListener("click", () => {
      cabinetSnapshotsExpandedNotes.add(path);
      cabinetSnapshotsRender(plugin, path, container);
    });
  }
  if (foot.firstChild) container.appendChild(foot);
  return true;
}

function cabinetSnapshotsApplies(plugin, context = {}) {
  try {
    if (context.species !== "prose") return null;
    const path = cabinetSnapshotsPath(context.path);
    const data = cabinetSnapshotsDataFor(plugin, path);
    if (!data) return null;
    cabinetSnapshotsRememberReferences(plugin, path, data);
    return { summary: cabinetSnapshotsSummary(data), count: data.versions.length };
  } catch (_) {
    return null;
  }
}

function cabinetSnapshotsPaintKey(plugin, path) {
  try {
    const notePath = cabinetSnapshotsPath(path);
    const data = cabinetSnapshotsDataFor(plugin, notePath);
    if (!data) return "";
    cabinetSnapshotsRememberReferences(plugin, notePath, data);
    return JSON.stringify([
      data.live,
      data.versions.map((version) => [
        version.id, version.ordinal, version.captured, version.label, version.words,
        version.words_delta, version.mode, version.text,
        cabinetSnapshotsChip(plugin, version, notePath).label,
      ]),
    ]);
  } catch (_) {
    return "";
  }
}

function cabinetSnapshotsBuildBody(plugin, context = {}) {
  const path = cabinetSnapshotsPath(context.path);
  if (!cabinetSnapshotsRender(plugin, path, context.container)) {
    throw new Error("The Snapshots cabinet has no cached history.");
  }
}

function cabinetSnapshotsResetForTests(plugin = null) {
  cabinetSnapshotsExpandedNotes.clear();
  cabinetSnapshotsResetModel(plugin);
  return true;
}

// A kept version with no reading copy, and none on its way, can have one made.
function cabinetSnapshotsRowAction(plugin, path, version) {
  if (version?.text !== "kept" || version.pending || cabinetSnapshotsReferencePath(version)) return null;
  if (typeof plugin?.proseSnapshotSheetPrint !== "function" || !plugin.proseSnapshotProviderApi?.()) return null;
  if (cabinetSnapshotsIsPrinting(plugin, path, version)) return null;
  return version.mode === "reading"
    ? { kind: "retry", label: "Retry", title: `Retry the reading copy for v${version.ordinal}` }
    : { kind: "create-reading", label: "Create reading task", title: `Create a reading task for v${version.ordinal}` };
}

class BobLedgerToolsCabinetSnapshotsMixin {
  setupCabinetSnapshots() {
    if (Array.isArray(this.cabinetSnapshotsReleases)) return false;
    this.cabinetSnapshotsKnownReferences = new Map();
    this.cabinetSnapshotsReleases = [
      propertyCardRegisterCabinetProvider(this, CABINET_SNAPSHOTS_KIND, {
        derived: true,
        deferWhileHidden: true,
        applies: (context) => cabinetSnapshotsApplies(this, context || {}),
        paintKey: (path) => cabinetSnapshotsPaintKey(this, path),
        buildBody: (context) => cabinetSnapshotsBuildBody(this, context || {}),
      }),
    ];
    try {
      const cache = this.app?.metadataCache;
      if (cache && typeof cache.on === "function" && typeof this.registerEvent === "function") {
        const ref = cache.on("changed", (file) => cabinetSnapshotsReferenceChanged(this, file));
        if (ref) this.registerEvent(ref);
      }
    } catch (_) {}
    return true;
  }

  teardownCabinetSnapshots() {
    for (const release of this.cabinetSnapshotsReleases || []) {
      try { release(); } catch (_) {}
    }
    this.cabinetSnapshotsReleases = null;
    try { this.proseSnapshotVersionModal?.close?.(); } catch (_) {}
    this.proseSnapshotVersionModal = null;
    cabinetSnapshotsResetForTests(this);
    return true;
  }
}
