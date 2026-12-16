// Cached, read-only model for the prose Snapshots cabinet. Bob owns the
// version rows and live drift; this decoder accepts only a complete v1 shape.
const CABINET_SNAPSHOTS_KIND = "snapshots";
const CABINET_SNAPSHOTS_VISIBLE_LIMIT = 5;

function cabinetSnapshotsPath(value) {
  if (typeof value !== "string") return "";
  const path = value.replace(/\\/g, "/").replace(/^\.\//, "").trim();
  if (!path || path.startsWith("/") || path.split("/").some((part) => !part || part === "..")) return "";
  return path;
}

function cabinetSnapshotsDecode(raw) {
  try {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Array.isArray(raw.versions)) return null;
    const live = raw.live;
    if (!live || typeof live !== "object" || Array.isArray(live) || typeof live.changed !== "boolean") return null;
    if (live.words_delta !== undefined && live.words_delta !== null && !Number.isInteger(live.words_delta)) return null;
    const seenIds = new Set();
    const seenOrdinals = new Set();
    const versions = [];
    for (const item of raw.versions) {
      if (!item || typeof item !== "object" || Array.isArray(item)) return null;
      if (typeof item.id !== "string" || !item.id.trim() || !Number.isInteger(item.ordinal) || item.ordinal < 1
        || typeof item.captured !== "string" || !item.captured.trim()) return null;
      if (seenIds.has(item.id) || seenOrdinals.has(item.ordinal)) return null;
      if (item.label !== undefined && item.label !== null && typeof item.label !== "string") return null;
      if (item.words !== undefined && item.words !== null && (!Number.isInteger(item.words) || item.words < 0)) return null;
      if (item.words_delta !== undefined && item.words_delta !== null && !Number.isInteger(item.words_delta)) return null;
      if (item.mode !== undefined && item.mode !== null && !["reading", "markdown_only"].includes(item.mode)) return null;
      if (!["kept", "damaged", "not_kept"].includes(item.text)) return null;
      if (item.reference !== undefined && item.reference !== null && !cabinetSnapshotsPath(item.reference)) return null;
      if (item.readings !== undefined && !Array.isArray(item.readings)) return null;
      const readings = [];
      for (const reading of item.readings || []) {
        if (!reading || typeof reading !== "object" || Array.isArray(reading)) return null;
        const path = cabinetSnapshotsPath(reading.path);
        if (!path) return null;
        readings.push(Object.freeze({ path }));
      }
      seenIds.add(item.id);
      seenOrdinals.add(item.ordinal);
      versions.push(Object.freeze({
        id: item.id,
        ordinal: item.ordinal,
        captured: item.captured,
        label: typeof item.label === "string" ? item.label : "",
        words: Number.isInteger(item.words) ? item.words : null,
        words_delta: Number.isInteger(item.words_delta) ? item.words_delta : null,
        mode: typeof item.mode === "string" ? item.mode : "",
        text: item.text,
        readings: Object.freeze(readings),
        reference: cabinetSnapshotsPath(item.reference),
        // Why a kept row has no copy here yet. Unknown reasons read as none.
        pending: ["queued", "elsewhere"].includes(item.pending) ? item.pending : "",
      }));
    }
    if (!versions.length) return null;
    versions.sort((left, right) => left.ordinal - right.ordinal);
    return Object.freeze({
      versions: Object.freeze(versions),
      live: Object.freeze({
        changed: live.changed,
        words_delta: Number.isInteger(live.words_delta) ? live.words_delta : null,
      }),
    });
  } catch (_) {
    return null;
  }
}

function cabinetSnapshotsDataFor(plugin, path) {
  try {
    const notePath = cabinetSnapshotsPath(path);
    if (!notePath || typeof plugin?.proseNoteCardSnapshot !== "function") return null;
    const snapshot = plugin.proseNoteCardSnapshot(notePath);
    if (!snapshot || snapshot.status !== "ready") return null;
    return cabinetSnapshotsDecode(snapshot.snapshots || snapshot.outline?.snapshots);
  } catch (_) {
    return null;
  }
}

function cabinetSnapshotsFindVersion(data, id) {
  if (!data || typeof id !== "string") return null;
  return data.versions.find((version) => version.id === id) || null;
}

function cabinetSnapshotsDate(captured) {
  try {
    const value = String(captured || "").trim().replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
    const time = Date.parse(value);
    return Number.isFinite(time) ? new Date(time) : null;
  } catch (_) {
    return null;
  }
}

function cabinetSnapshotsDateLabel(captured) {
  const date = cabinetSnapshotsDate(captured);
  if (!date) return String(captured || "Unknown date");
  try {
    const month = new Intl.DateTimeFormat(undefined, { month: "short" }).format(date);
    const day = new Intl.DateTimeFormat(undefined, { day: "numeric" }).format(date);
    const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
    return `${month} ${day} · ${time}`;
  } catch (_) {
    return date.toISOString().slice(0, 16).replace("T", " · ");
  }
}

function cabinetSnapshotsAgeLabel(captured, now = Date.now()) {
  const date = cabinetSnapshotsDate(captured);
  if (!date) return "date unknown";
  const minutes = Math.max(0, Math.floor((Number(now) - date.getTime()) / 60000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function cabinetSnapshotsWordCount(words) {
  if (!Number.isInteger(words) || words < 0) return "word count unavailable";
  const count = new Intl.NumberFormat().format(words);
  return `${count} ${words === 1 ? "word" : "words"}`;
}

function cabinetSnapshotsDelta(delta, { word = false } = {}) {
  if (!Number.isInteger(delta)) return "";
  if (delta === 0) return "edited";
  const amount = `${delta > 0 ? "+" : "−"}${new Intl.NumberFormat().format(Math.abs(delta))}`;
  if (!word) return amount;
  return `${amount} ${Math.abs(delta) === 1 ? "word" : "words"}`;
}

function cabinetSnapshotsSummary(data, now = Date.now()) {
  const latest = data?.versions?.[data.versions.length - 1];
  if (!latest) return "";
  const parts = [`v${latest.ordinal}`, cabinetSnapshotsAgeLabel(latest.captured, now)];
  if (data.live.changed) {
    const drift = cabinetSnapshotsDelta(data.live.words_delta, { word: true });
    if (drift) parts.push(drift);
  }
  return parts.join(" · ");
}

function cabinetSnapshotsReferencePath(version) {
  if (!version) return "";
  const explicit = cabinetSnapshotsPath(version.reference);
  if (explicit) return explicit;
  const reading = Array.isArray(version.readings) ? version.readings.find((item) => cabinetSnapshotsPath(item?.path)) : null;
  return cabinetSnapshotsPath(reading?.path);
}

function cabinetSnapshotsReferenceInfo(plugin, version) {
  const path = cabinetSnapshotsReferencePath(version);
  if (!path) return { path: "", label: version?.mode === "markdown_only" ? "md only" : "no reading copy", title: "" };
  try {
    const file = plugin?.app?.vault?.getAbstractFileByPath?.(path);
    if (!file) return { path, label: "not here yet", title: `Reading copy ${path} has not synced to this host` };
    const cache = plugin?.app?.metadataCache?.getFileCache?.(file);
    const frontmatter = cache?.frontmatter;
    if (!frontmatter || typeof frontmatter !== "object" || Array.isArray(frontmatter)) {
      return { path, label: "not here yet", title: `Reference details for ${path} are not cached yet` };
    }
    const count = [frontmatter.comment_count, frontmatter.comments_count, frontmatter.notes_count, frontmatter.highlights_count]
      .find((value) => Number.isInteger(value) && value >= 0);
    return cabinetSnapshotsStatusChip(path, frontmatter.status, Number.isInteger(count) ? count : 0);
  } catch (_) {
    return { path, label: "not here yet", title: `Reference details for ${path} are unavailable` };
  }
}

// One reading copy's chip from its reference's `status:`. `count` is its
// notes, or null when unknown (bob's status alone carries no count).
function cabinetSnapshotsStatusChip(path, rawStatus, count = null) {
  const status = typeof rawStatus === "string" ? rawStatus.trim().toLowerCase() : "";
  if (["read", "done", "finished", "complete", "completed"].includes(status)) {
    if (!Number.isInteger(count)) return { path, label: "✓ read", title: `Open ${path}, read` };
    const label = `${count} ${count === 1 ? "note" : "notes"}`;
    return { path, label: `✓ ${label}`, title: `Open ${path}, read with ${label}` };
  }
  if (["wip", "reading", "in_progress", "doing"].includes(status)) {
    return { path, label: "◐ reading", title: `Reading task for ${path} is in progress` };
  }
  if (["abandoned", "dropped"].includes(status)) {
    return { path, label: "⊗ abandoned", title: `Reading task for ${path} was abandoned` };
  }
  return { path, label: "○ to read", title: `Reading task for ${path} is open` };
}

// True while Bob Prose is making this version's reading copy right now.
function cabinetSnapshotsIsPrinting(plugin, notePath, version) {
  try {
    const api = plugin?.proseSnapshotProviderApi?.();
    return Boolean(version?.id && api?.snapshotPrinting?.(notePath)?.includes?.(version.id));
  } catch (_) {
    return false;
  }
}

function cabinetSnapshotsChip(plugin, version, notePath = "") {
  const path = cabinetSnapshotsReferencePath(version);
  if (version?.text === "not_kept") return { path, label: "text not kept", title: "This reading copy has no saved source text" };
  if (version?.text === "damaged") return { path, label: "damaged", title: "Bob could not verify this saved text" };
  if (cabinetSnapshotsIsPrinting(plugin, notePath, version)) {
    return { path: "", label: "printing…", title: "The reading copy is being made now" };
  }
  if (path) return cabinetSnapshotsReferenceInfo(plugin, version);
  if (version?.pending === "queued") {
    return { path: "", label: "waiting to file", title: "The PDF is queued on this host. Its reading task appears when it is filed." };
  }
  if (version?.pending === "elsewhere") {
    return { path: "", label: "not here yet", title: "Another host made this reading copy. Its reference hasn't synced here." };
  }
  return version?.mode === "reading"
    ? { path: "", label: "no reading copy", title: "A reading copy was requested but was not filed" }
    : { path: "", label: "md only", title: "Saved Markdown only" };
}

function cabinetSnapshotsRememberReferences(plugin, notePath, data) {
  try {
    if (!(plugin?.cabinetSnapshotsKnownReferences instanceof Map)) plugin.cabinetSnapshotsKnownReferences = new Map();
    const paths = new Set();
    for (const version of data?.versions || []) {
      const path = cabinetSnapshotsReferencePath(version);
      if (path) paths.add(path);
    }
    if (paths.size) plugin.cabinetSnapshotsKnownReferences.set(notePath, paths);
    else plugin.cabinetSnapshotsKnownReferences.delete(notePath);
    while (plugin.cabinetSnapshotsKnownReferences.size > 512) {
      plugin.cabinetSnapshotsKnownReferences.delete(plugin.cabinetSnapshotsKnownReferences.keys().next().value);
    }
    return paths;
  } catch (_) {
    return new Set();
  }
}

// A new reading copy names its prose note in `source_note`. When one lands for
// an open note that doesn't list it, only bob can say which version it belongs to.
function cabinetSnapshotsLandedCopyNote(plugin, path) {
  try {
    const file = plugin?.app?.vault?.getAbstractFileByPath?.(path);
    const cache = plugin?.app?.metadataCache;
    const source = cache?.getFileCache?.(file)?.frontmatter?.source_note;
    if (typeof source !== "string") return "";
    const link = source.trim().replace(/^\[\[/, "").replace(/\]\]$/, "").split(/[|#]/)[0].trim();
    const target = link ? cache.getFirstLinkpathDest?.(link, path) : null;
    return cabinetSnapshotsPath(target?.path);
  } catch (_) {
    return "";
  }
}

function cabinetSnapshotsReferenceChanged(plugin, file) {
  const path = cabinetSnapshotsPath(file?.path);
  if (!path) return false;
  // A reading copy bob already listed: its chip reads this frontmatter now.
  try {
    if (plugin?.snapshotServiceReading?.(path) && typeof cabinetSnapshotsRepaintMounts === "function") {
      cabinetSnapshotsRepaintMounts(plugin);
    }
  } catch (_) {}
  const known = plugin?.cabinetSnapshotsKnownReferences;
  if (known instanceof Map) {
    for (const paths of known.values()) {
      if (!paths?.has(path)) continue;
      try { plugin.scheduleProseNoteCardRefresh?.(); } catch (_) {}
      return true;
    }
  }
  const notePath = cabinetSnapshotsLandedCopyNote(plugin, path);
  if (!notePath || !cabinetSnapshotsDataFor(plugin, notePath)) return false;
  try { void plugin.proseSnapshotProviderApi?.()?.snapshotRefresh?.(notePath); } catch (_) {}
  return true;
}

function cabinetSnapshotsResetModel(plugin = null) {
  try { plugin?.cabinetSnapshotsKnownReferences?.clear?.(); } catch (_) {}
  return true;
}
