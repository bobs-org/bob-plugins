// Snapshot sheet model: preview -> view model, button labels, toasts, and
// unchanged handling. Pure: bob's preview JSON is the authority, this layer
// never recomputes versions or drift.
const PROSE_SNAPSHOT_SHEET_MOBILE_NOTICE = "Snapshots need the desktop app.";
const PROSE_SNAPSHOT_SHEET_MISSING_NOTICE = "Open a prose note to take a snapshot.";
const PROSE_SNAPSHOT_SHEET_WRITE_TIMEOUT_MS = 120000;

function proseSnapshotSheetCleanPath(value) {
  if (typeof value !== "string") return "";
  const path = value.replace(/\\/g, "/").replace(/^\.\//, "").trim();
  if (!path || path.startsWith("/") || path.split("/").some((part) => !part || part === "..")) return "";
  return path;
}

function proseSnapshotSheetIsProse(plugin, path) {
  try {
    if (typeof plugin?.proseNoteCardModelFor === "function") {
      const model = plugin.proseNoteCardModelFor(path);
      if (model) return true;
    }
  } catch (_) {}
  try {
    const frontmatter = plugin?.proseNoteCardFrontmatter?.(path) || plugin?.homeCardFrontmatter?.(path) || null;
    const type = frontmatter && frontmatter.type;
    const values = Array.isArray(type) ? type : [type];
    return values.some((value) => {
      const text = String(value || "").replace(/^\[\[/, "").replace(/\]\]$/, "").trim().toLowerCase();
      return text === "prose" || text === "article";
    });
  } catch (_) {
    return false;
  }
}

function proseSnapshotSheetActivePath(plugin, override = "") {
  if (override) return proseSnapshotSheetCleanPath(override);
  try {
    const view = typeof plugin?.getActiveMarkdownView === "function"
      ? plugin.getActiveMarkdownView()
      : plugin?.app?.workspace?.getActiveViewOfType?.(MarkdownView);
    if (view?.file?.path) return proseSnapshotSheetCleanPath(view.file.path);
  } catch (_) {}
  try {
    const file = plugin?.app?.workspace?.getActiveFile?.();
    if (file?.path) return proseSnapshotSheetCleanPath(file.path);
  } catch (_) {}
  return "";
}

function proseSnapshotSheetPreviewState(preview) {
  const json = preview && preview.json ? preview.json : preview;
  if (!json || typeof json !== "object") return { kind: "failed", message: "bob could not preview this snapshot." };
  const version = json.version && typeof json.version === "object" ? json.version : null;
  const ordinal = version && Number.isInteger(version.ordinal) ? version.ordinal : null;
  const nextLabel = ordinal ? `v${ordinal}` : "next version";
  const words = version && Number.isInteger(version.words) ? version.words : null;
  const delta = version && Number.isInteger(version.words_delta) ? version.words_delta : null;
  const created = version ? version.created !== false : true;
  if (json.written === false) {
    const existing = version && (version.id || ordinal) ? `v${ordinal || "?"}` : "latest";
    return {
      kind: "unchanged",
      ordinal,
      headline: `Unchanged since ${existing}.`,
      primary: json?.reading?.state === "exists" || (version && version.hasReadingCopy) ? "Print again" : "Create reading task",
      markdownOnlyEnabled: false,
      markdownOnlyHint: "Nothing new to keep",
    };
  }
  const taskNote = json?.reading?.task?.note || json?.parent || "";
  return {
    kind: created === false && json?.reading?.state === "exists" ? "unchanged" : "changed",
    ordinal,
    nextLabel,
    words,
    wordsDelta: delta,
    label: typeof version?.label === "string" ? version.label : "",
    taskNote: typeof taskNote === "string" ? taskNote : "",
    headline: ordinal ? `${nextLabel} · ${Number.isInteger(words) ? words.toLocaleString() + " words" : "preview"}` : "Preview",
    primary: "Snapshot + reading task",
    secondary: "Markdown only",
    markdownOnlyEnabled: true,
  };
}

function proseSnapshotSheetDeltaText(delta) {
  if (!Number.isInteger(delta)) return "";
  if (delta === 0) return "edited";
  const sign = delta > 0 ? "+" : "−";
  return `${sign}${Math.abs(delta).toLocaleString()}`;
}

function proseSnapshotSheetToastForKept(kept) {
  const ordinal = kept && Number.isInteger(kept.ordinal) ? kept.ordinal : null;
  const label = ordinal ? `v${ordinal}` : "version";
  return `${label} kept`;
}

function proseSnapshotSheetToastForResult(result) {
  const json = result && result.json ? result.json : null;
  const version = json && json.version ? json.version : null;
  const label = version && Number.isInteger(version.ordinal) ? `v${version.ordinal}` : "version";
  if (!result || result.ok !== true) {
    const message = result && (result.message || (result.json && result.json.error)) ? String(result.message || result.json.error) : "bob could not finish the snapshot.";
    return { kind: "kept-failed", text: `${label} kept · reading copy failed`, detail: message };
  }
  const state = json && json.reading ? json.reading.state : "";
  if (json && json.written === false) return { kind: "unchanged", text: `Unchanged since ${label}.` };
  if (state === "filed") return { kind: "ready", text: `${label} ready to read` };
  if (state === "queued") return { kind: "waiting", text: `${label} kept · waiting to file` };
  if (state === "failed" || state === "busy" || state === "elsewhere") {
    return { kind: "kept-failed", text: `${label} kept · reading copy failed` };
  }
  if (state === "skipped") return { kind: "kept", text: `${label} kept` };
  return { kind: "kept", text: `${label} kept` };
}

function proseSnapshotSheetUnreadLine(data) {
  try {
    const versions = Array.isArray(data?.versions) ? data.versions : [];
    const unread = versions.filter((version) => {
      if (!version || version.mode !== "reading") return false;
      const chip = version.chip || version.reading || "";
      return chip === "to_read" || chip === "reading" || /to read|reading/i.test(String(chip));
    });
    if (!unread.length) return "";
    const latest = unread[unread.length - 1];
    const ordinal = Number.isInteger(latest.ordinal) ? `v${latest.ordinal}` : "latest";
    return `${ordinal}'s reading copy is still unread.`;
  } catch (_) {
    return "";
  }
}
