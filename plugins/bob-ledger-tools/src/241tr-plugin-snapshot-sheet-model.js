// Snapshot sheet model: bob's JSON in, sheet text and toasts out. Pure. bob
// decides the version, the difference and the destination; nothing here guesses.
const PROSE_SNAPSHOT_SHEET_MOBILE_NOTICE = "Snapshots need the desktop app.";
const PROSE_SNAPSHOT_SHEET_MISSING_NOTICE = "Open a prose note to take a snapshot.";
const PROSE_SNAPSHOT_SHEET_PROVIDER_NOTICE = "Snapshots need current versions of bob and the Bob Prose plugin.";

const proseSnapshotSheetCleanPath = cabinetSnapshotsPath;

function proseSnapshotSheetIsProse(plugin, path) {
  try {
    if (plugin?.proseNoteCardModelFor?.(path)) return true;
  } catch (_) {}
  try {
    const frontmatter = plugin?.proseNoteCardFrontmatter?.(path) || plugin?.homeCardFrontmatter?.(path) || null;
    const type = frontmatter && frontmatter.type;
    return (Array.isArray(type) ? type : [type]).some((value) => {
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
    return proseSnapshotSheetCleanPath(plugin?.app?.workspace?.getActiveFile?.()?.path);
  } catch (_) {
    return "";
  }
}

function proseSnapshotSheetVersionName(version) {
  return Number.isInteger(version?.ordinal) ? `v${version.ordinal}` : "This version";
}

function proseSnapshotSheetNoteName(path) {
  return String(path || "").split("/").pop().replace(/\.md$/i, "");
}

function proseSnapshotSheetDeltaText(delta, previous, now = Date.now()) {
  if (!Number.isInteger(previous?.ordinal)) return "";
  const since = `v${previous.ordinal}, ${cabinetSnapshotsAgeLabel(previous.captured, now)}`;
  if (!Number.isInteger(delta)) return `after ${since}`;
  if (delta === 0) return `edited since ${since}`;
  return `${new Intl.NumberFormat().format(Math.abs(delta))} ${delta > 0 ? "more" : "fewer"} than ${since}`;
}

// What the sheet shows for one `bob prose snapshot` preview. `null` means bob
// hasn't answered yet. `copyLabel` is the cabinet's chip for an existing copy.
function proseSnapshotSheetModel(preview, { now = Date.now(), copyLabel = "" } = {}) {
  const model = {
    kind: "changed",
    versionName: "",
    versionId: "",
    again: false,
    version: { key: "…", text: "…" },
    third: { key: "Task", lead: "goes to", name: "…", path: "", changeable: false },
    primary: { label: "Snapshot + reading task", dek: "Keeps this text, prints a PDF, and adds a task to read it.", disabled: false },
    secondary: { label: "Markdown only", dek: "Keeps this text. No PDF, no task.", disabled: false },
    warnings: [],
    message: "",
  };
  if (!preview) return { ...model, kind: "loading" };
  const version = preview.ok === true && preview.json?.version ? preview.json.version : null;
  if (!version) {
    return {
      ...model,
      kind: "refused",
      version: { key: "", text: "No preview" },
      third: { ...model.third, name: "—" },
      message: String(preview.message || "bob could not preview this snapshot."),
    };
  }
  const reading = preview.json.reading || {};
  const name = proseSnapshotSheetVersionName(version);
  const taskPath = typeof reading.task?.note === "string" ? reading.task.note : "";
  model.versionName = name;
  model.warnings = (Array.isArray(preview.json.warnings) ? preview.json.warnings : [])
    .filter((warning) => typeof warning === "string" && warning.trim());
  if (taskPath) {
    model.third = { ...model.third, name: proseSnapshotSheetNoteName(taskPath), path: taskPath, changeable: true };
  }
  if (reading.state === "failed") {
    // bob can't place the reading task. The text can still be kept.
    model.third = { ...model.third, lead: "", name: "needs a home", changeable: true };
    model.message = String(reading.error?.message || "bob can't make this reading copy.").split("\n")[0];
    model.primary.disabled = true;
  }
  if (version.unchanged !== true) {
    const delta = proseSnapshotSheetDeltaText(version.words_delta, version.previous, now);
    model.version = { key: name, text: [cabinetSnapshotsWordCount(version.words), delta].filter(Boolean).join(" · ") };
    return model;
  }
  model.kind = "unchanged";
  model.versionId = typeof version.id === "string" ? version.id : "";
  model.version = { key: name, text: `Unchanged since ${name}, ${cabinetSnapshotsAgeLabel(version.captured, now)}.` };
  model.secondary = { label: "Markdown only", dek: "Nothing new to keep", disabled: true };
  if (["would_file", "failed"].includes(reading.state)) {
    model.primary = { ...model.primary, label: `Create reading task for ${name}`, dek: "Prints the kept text and adds a task to read it." };
    return model;
  }
  model.again = true;
  model.primary = { ...model.primary, label: `Print ${name} again`, dek: "Prints the same text and adds another task." };
  const copy = {
    queued: "waiting to file",
    elsewhere: "made on another host, not here yet",
  }[reading.state] || copyLabel;
  model.third = { key: "Copy", lead: "", name: copy ? `already made · ${copy}` : "already made", path: "", changeable: false };
  return model;
}

// One quiet line about an earlier copy Bryan hasn't read. Never a refusal.
function proseSnapshotSheetUnreadLine(plugin, path, exceptId = "") {
  try {
    const versions = cabinetSnapshotsDataFor(plugin, path)?.versions || [];
    const latest = [...versions].reverse().find((version) => cabinetSnapshotsReferencePath(version));
    if (!latest || latest.id === exceptId) return "";
    return ["○ to read", "◐ reading"].includes(cabinetSnapshotsChip(plugin, latest).label)
      ? `v${latest.ordinal}'s reading copy is still unread.` : "";
  } catch (_) {
    return "";
  }
}

// The closing toast for one finished request, or null when `vN kept` already
// said everything. `action` names the toast's one button.
function proseSnapshotSheetToast(result, { markdownOnly = false, keptShown = false } = {}) {
  const json = result?.ok === true ? result.json : null;
  const version = json?.version || result?.kept || null;
  const name = proseSnapshotSheetVersionName(version);
  const versionId = typeof version?.id === "string" ? version.id : "";
  if (!json) {
    const detail = String(result?.message || "bob could not finish the snapshot.");
    if (!result?.kept) return { kind: "refused", text: detail, detail: "", action: "", versionId: "" };
    return { kind: "failed", text: `${name} kept · reading copy failed`, detail, action: "retry", versionId };
  }
  const reading = json.reading || {};
  const ref = typeof reading.ref === "string" ? reading.ref : "";
  const detail = (Array.isArray(json.warnings) ? json.warnings : []).find((warning) => typeof warning === "string" && warning) || "";
  const toast = (kind, text, extra = {}) => ({ kind, text, detail, action: "", versionId, ref, ...extra });
  if (markdownOnly || reading.state === "skipped") {
    if (version.unchanged === true) return toast("unchanged", `Unchanged since ${name}. Nothing new to keep.`);
    return keptShown && !detail ? null : toast("kept", `${name} kept`);
  }
  switch (reading.state) {
    case "filed": return toast("ready", `${name} ready to read`, { action: ref ? "open" : "" });
    case "exists": return toast("exists", `${name} already has a reading copy`, { action: ref ? "open" : "" });
    case "queued": return toast("waiting", `${name} kept · waiting to file`);
    case "elsewhere": return toast("elsewhere", `${name}'s reading copy was made on another host`, { detail: "It isn't here yet." });
    case "busy": return toast("busy", `${name} is already printing`);
    default: return toast("failed", `${name} kept · reading copy failed`, {
      action: "retry",
      detail: String(reading.error?.message || detail || ""),
    });
  }
}
