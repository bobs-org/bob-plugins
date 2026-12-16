// Snapshot sheet model for every eligible note: `bob snapshots keep -f json`
// (snapshot_write_v1) in, sheet rows and buttons out. Pure. bob decides the
// subject, the version, the drift, and where the task goes; the sheet names
// them. Prose notes keep their own `bob prose snapshot` model (241tr).
const NOTE_SNAPSHOT_SHEET_SPECIES = Object.freeze(["album", "track", "record", "project", "area", "notebook", "prose", "note"]);
// Kinds bob refuses. The plugin's own predicates spot them, and bob's answer
// supplies the sentence; the sheet never opens for them.
const NOTE_SNAPSHOT_SHEET_REFUSED_SPECIES = Object.freeze(["bank", "root", "day", "week", "quarter", "year", "ref", "mail"]);
// Refusals that mean the note can never be kept, so a sheet would be useless.
const NOTE_SNAPSHOT_SHEET_CLOSING_CODES = Object.freeze(["not-eligible", "note-not-found", "conflict-copy"]);
const NOTE_SNAPSHOT_SHEET_ALBUM_FAMILY = Object.freeze(["album", "track", "record"]);
const NOTE_SNAPSHOT_SHEET_READ_STATUSES = Object.freeze(["read", "done", "finished", "complete", "completed"]);
const NOTE_SNAPSHOT_SHEET_PRINTED_STATES = Object.freeze(["exists", "queued", "elsewhere"]);
const NOTE_SNAPSHOT_SHEET_OPTIONS = Object.freeze({
  showHidden: Object.freeze({ flag: "-U", label: "Show #hide notes", title: "Print notes tagged #hide, as bob ref create -U" }),
  closed: Object.freeze({ flag: "-C", label: "Include closed tasks", title: "Print closed tasks and full task logs, as bob ref create -C" }),
});

function noteSnapshotSheetIsMail(frontmatter) {
  try {
    if (!frontmatter || typeof frontmatter !== "object") return false;
    if (frontmatter.gmail_thread_id !== undefined && frontmatter.gmail_thread_id !== null && String(frontmatter.gmail_thread_id).trim()) return true;
    const type = frontmatter.type;
    return (Array.isArray(type) ? type : [type]).some((value) => String(value || "").replace(/^\[\[/, "").replace(/\]\]$/, "").trim().toLowerCase() === "mail");
  } catch (_) {
    return false;
  }
}

function noteSnapshotSheetFrontmatter(plugin, path) {
  try {
    const file = plugin?.app?.vault?.getAbstractFileByPath?.(path);
    const frontmatter = file ? plugin?.app?.metadataCache?.getFileCache?.(file)?.frontmatter : null;
    return frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter) ? frontmatter : {};
  } catch (_) {
    return {};
  }
}

// The note's species by the cards' own predicates: an eligible one, a refused
// one, or `note` for an ordinary untyped note. bob has the last word.
function noteSnapshotSheetSpecies(plugin, path) {
  const notePath = proseSnapshotSheetCleanPath(path);
  if (!notePath) return "note";
  const frontmatter = noteSnapshotSheetFrontmatter(plugin, notePath);
  if (noteSnapshotSheetIsMail(frontmatter)) return "mail";
  let species = null;
  try {
    species = typeof propertyCardNoteSpecies === "function" ? propertyCardNoteSpecies({ path: notePath, frontmatter }) : null;
  } catch (_) {
    species = null;
  }
  if (NOTE_SNAPSHOT_SHEET_SPECIES.includes(species) || NOTE_SNAPSHOT_SHEET_REFUSED_SPECIES.includes(species)) return species;
  return "note";
}

// bob's subject kind refines the plugin's guess: a terminal project the card
// doesn't claim is still a project, and an album page stays a track or record.
// A page under the album's track tree is a track even when Obsidian hasn't
// indexed its frontmatter yet (cold open); the badge and title re-derive
// once metadata arrives while the sheet is open.
function noteSnapshotSheetSpeciesFromBob(kind, species, { note = "", subject = "" } = {}) {
  const page = NOTE_SNAPSHOT_SHEET_SPECIES.includes(species) ? species : "note";
  if (kind === "album") {
    if (snapshotServiceNotePath(note) === snapshotServiceNotePath(subject) || !note) return "album";
    const noteRoute = snapshotServiceRoute(note);
    const subjectRoute = snapshotServiceRoute(subject);
    if (noteRoute && subjectRoute && noteRoute.toLowerCase().startsWith(`${subjectRoute.toLowerCase()}/tracks/`)) return "track";
    return page === "track" ? "track" : "record";
  }
  if (["prose", "project", "area", "notebook", "note"].includes(kind)) return kind;
  return page;
}

function noteSnapshotSheetPlural(count, one, many = `${one}s`) {
  const value = Number.isInteger(count) ? count : 0;
  return `${new Intl.NumberFormat().format(value)} ${value === 1 ? one : many}`;
}

function noteSnapshotSheetMeasureText(measure) {
  if (!measure || !Number.isInteger(measure.value)) return "";
  if (measure.unit === "words") return cabinetSnapshotsWordCount(measure.value);
  if (measure.unit === "records") return noteSnapshotSheetPlural(measure.value, "record");
  if (measure.unit === "open_tasks") return noteSnapshotSheetPlural(measure.value, "open task");
  return `${new Intl.NumberFormat().format(measure.value)} ${String(measure.unit).replace(/_/g, " ")}`;
}

// `2 new · 5 edited since v6, 3h ago`, or "" when no record changed.
function noteSnapshotSheetMembersText(members, previous, now = Date.now()) {
  if (!members || !Number.isInteger(previous?.ordinal)) return "";
  const parts = [
    members.added ? `${members.added} new` : "",
    members.edited ? `${members.edited} edited` : "",
    members.removed ? `${members.removed} removed` : "",
    members.moved ? `${members.moved} moved` : "",
  ].filter(Boolean);
  if (!parts.length) return "";
  return `${parts.join(" · ")} since v${previous.ordinal}, ${cabinetSnapshotsAgeLabel(previous.captured, now)}`;
}

// `this note and 2 embedded notes`: bob keeps each one-level embed's bytes.
function noteSnapshotSheetKeepsText(species, measure, embeds = 0) {
  if (NOTE_SNAPSHOT_SHEET_ALBUM_FAMILY.includes(species)) {
    return ["the whole album", noteSnapshotSheetMeasureText(measure)].filter(Boolean).join(" · ");
  }
  return embeds > 0 ? `this note and ${noteSnapshotSheetPlural(embeds, "embedded note")}` : "this note";
}

function noteSnapshotSheetOrdinalOf(subject, id) {
  if (!subject || typeof id !== "string" || !id) return null;
  const version = (subject.versions || []).find((item) => item.id === id);
  return Number.isInteger(version?.ordinal) ? version.ordinal : null;
}

// What the print target's own content did since it was kept, from bob's
// cached list. A track that only its siblings changed under reads unchanged.
// Uses the per-target counts bob now reports (`1 edited since v6`).
function noteSnapshotSheetTargetDrift(subject, target) {
  const route = snapshotServiceRoute(target);
  const live = route ? subject?.live?.targets?.[route] : null;
  if (!live) return "";
  if (live.changed === false) {
    const ordinal = noteSnapshotSheetOrdinalOf(subject, live.unchangedSince);
    return ordinal ? `unchanged since v${ordinal}` : "unchanged";
  }
  const members = Array.isArray(live.members)
    ? ""
    : cabinetSnapshotsMembersText(live.members);
  const latest = subject?.latest;
  const since = Number.isInteger(latest?.ordinal) ? `since v${latest.ordinal}` : "";
  if (members) return `${members} ${since}`.trim();
  return since ? `changed ${since}` : "changed";
}

function noteSnapshotSheetReadingStatus(status) {
  const value = String(status || "").trim().toLowerCase();
  if (NOTE_SNAPSHOT_SHEET_READ_STATUSES.includes(value)) return "read";
  if (["abandoned", "dropped", "skipped"].includes(value)) return "abandoned";
  return "unread";
}

// One quiet line about the target's latest copy Bryan hasn't read yet.
function noteSnapshotSheetUnreadLine(subject, target, { exceptId = "", targetName = "", page = false } = {}) {
  try {
    const route = snapshotServiceRoute(target);
    if (!subject || !route) return "";
    for (const version of [...(subject.versions || [])].reverse()) {
      const reading = (version.readings || []).find((item) => item.target === route);
      if (!reading) continue;
      if (version.id === exceptId || noteSnapshotSheetReadingStatus(reading.status) !== "unread") return "";
      return page && targetName
        ? `v${version.ordinal}'s ${targetName} copy is still unread.`
        : `v${version.ordinal}'s reading copy is still unread.`;
    }
  } catch (_) {}
  return "";
}

function noteSnapshotSheetOptionRows(species, { closed = false, showHidden = false, closedPreset = false } = {}) {
  const rows = [];
  if (NOTE_SNAPSHOT_SHEET_ALBUM_FAMILY.includes(species)) rows.push({ key: "showHidden", ...NOTE_SNAPSHOT_SHEET_OPTIONS.showHidden, checked: showHidden === true });
  if (["project", "area"].includes(species) || closedPreset === true || closed === true) {
    rows.push({ key: "closed", ...NOTE_SNAPSHOT_SHEET_OPTIONS.closed, checked: closed === true });
  }
  return rows;
}

// What the sheet shows for one `bob snapshots keep NOTE -f json` preview, typed
// by the SnapshotService. `null` means bob hasn't answered yet. `subject` is the
// service's cached history for the note, `copyLabel` the chip of an existing copy.
function noteSnapshotSheetModel(preview, settings = {}) {
  const now = Number.isFinite(settings.now) ? settings.now : Date.now();
  const options = settings.options || {};
  const pageName = String(settings.targetName || "");
  let species = NOTE_SNAPSHOT_SHEET_SPECIES.includes(settings.species) ? settings.species : "note";
  const model = {
    kind: "changed",
    species,
    versionName: "",
    versionId: "",
    again: false,
    target: "",
    page: false,
    keeps: { key: "Keeps", text: noteSnapshotSheetKeepsText(species, null, settings.embeds) },
    version: { key: "…", text: "…" },
    prints: null,
    third: { key: "Task", lead: "goes to", name: "…", path: "", changeable: false },
    options: noteSnapshotSheetOptionRows(species, options),
    primary: { label: "Snapshot + reading task", dek: "Keeps this text, prints a PDF, and adds a task to read it.", disabled: false },
    secondary: { label: "Markdown only", dek: "Keeps this text. No PDF, no task.", disabled: false },
    notes: [],
    warnings: [],
    message: "",
    closing: false,
    code: "",
  };
  if (!preview) return { ...model, kind: "loading" };
  const json = preview.ok === true && preview.json && typeof preview.json === "object" ? preview.json : null;
  const version = json?.version && typeof json.version === "object" ? json.version : null;
  if (!version) {
    const code = String(preview.code || json?.error?.code || "");
    return {
      ...model,
      kind: "refused",
      code,
      closing: NOTE_SNAPSHOT_SHEET_CLOSING_CODES.includes(code),
      version: { key: "", text: "No preview" },
      third: { ...model.third, name: "—" },
      message: String(preview.message || json?.error?.message || "bob could not preview this snapshot."),
    };
  }
  species = noteSnapshotSheetSpeciesFromBob(json.kind, species, { note: json.note, subject: json.subject });
  const album = NOTE_SNAPSHOT_SHEET_ALBUM_FAMILY.includes(species);
  const reading = json.reading && typeof json.reading === "object" ? json.reading : {};
  const target = snapshotServiceRoute(reading.target || json.target || "");
  const page = Boolean(target && target !== snapshotServiceRoute(json.subject || ""));
  const name = proseSnapshotSheetVersionName(version);
  const what = album ? "the album" : "this text";
  const subject = settings.subject || null;
  model.species = species;
  model.versionName = name;
  model.target = target;
  model.page = page;
  model.keeps = { key: "Keeps", text: noteSnapshotSheetKeepsText(species, version.measure, settings.embeds) };
  model.options = noteSnapshotSheetOptionRows(species, options);
  model.warnings = (Array.isArray(json.warnings) ? json.warnings : []).filter((line) => typeof line === "string" && line.trim());
  if (typeof json.disclosure === "string" && json.disclosure.trim()) model.notes.push(json.disclosure.trim());
  if (album) model.secondary = { ...model.secondary, dek: "Keeps the album. No PDF, no task." };
  const printedFrom = noteSnapshotSheetOrdinalOf(subject, reading.printed_from);
  if (page) {
    const cached = noteSnapshotSheetTargetDrift(subject, target);
    const freshSaysChange = version.unchanged === false
      || ["would_file", "filed", "failed", "busy"].includes(reading.state);
    const drift = NOTE_SNAPSHOT_SHEET_PRINTED_STATES.includes(reading.state) && printedFrom
      ? `already printed from v${printedFrom}`
      : (cached.includes("unchanged") && freshSaysChange ? "checking…" : cached);
    model.prints = { key: "Prints", text: [pageName || target.split("/").pop(), drift].filter(Boolean).join(" · ") };
  }
  const taskPath = typeof reading.task?.note === "string" ? reading.task.note : "";
  if (taskPath) model.third = { ...model.third, name: proseSnapshotSheetNoteName(taskPath), path: taskPath, changeable: true };
  if (reading.state === "failed") {
    model.third = { ...model.third, lead: "", name: "needs a home", changeable: true };
    model.message = String(reading.error?.message || "bob can't make this reading copy.").split("\n")[0];
    model.primary = { ...model.primary, disabled: true };
  }
  const printed = NOTE_SNAPSHOT_SHEET_PRINTED_STATES.includes(reading.state);
  if (printed) {
    const copy = { queued: "waiting to file", elsewhere: "made on another host, not here yet" }[reading.state] || settings.copyLabel || "";
    const from = printedFrom ? ` from v${printedFrom}` : "";
    model.third = { key: "Copy", lead: "", name: `already made${from}${copy ? ` · ${copy}` : ""}`, path: "", changeable: false };
  }
  const forPage = page && pageName ? ` · ${pageName}` : "";
  if (version.unchanged !== true) {
    const members = album ? noteSnapshotSheetMembersText(version.members, version.previous, now) : "";
    const delta = members || proseSnapshotSheetDeltaText(version.measure?.delta, version.previous, now);
    const measure = album ? "" : noteSnapshotSheetMeasureText(version.measure);
    model.version = { key: name, text: [measure, delta].filter(Boolean).join(" · ") || (version.previous ? "" : "the first version") };
    if (album) model.primary = { ...model.primary, dek: `Keeps the album, prints ${page && pageName ? pageName : "it"}, and adds a task to read it.` };
    if (printed) {
      const already = printedFrom ? ` is already printed from v${printedFrom}` : " is already printed";
      model.primary = {
        ...model.primary,
        label: `Keep ${name} · ${page && pageName ? pageName : "the note"}${already}`,
        dek: `Keeps ${what}. The earlier reading copy still answers.`,
      };
    }
    return model;
  }
  model.kind = "unchanged";
  model.versionId = typeof version.id === "string" ? version.id : "";
  model.version = { key: name, text: `Unchanged since ${name}, ${cabinetSnapshotsAgeLabel(version.captured, now)}.` };
  model.secondary = { label: "Markdown only", dek: "Nothing new to keep", disabled: true };
  if (!printed) {
    model.primary = { ...model.primary, label: `Create reading task for ${name}${forPage}`, dek: "Prints the kept text and adds a task to read it." };
    return model;
  }
  model.again = true;
  model.primary = { ...model.primary, label: `Print ${name}${forPage} again`, dek: "Prints the same text and adds another task." };
  return model;
}

// The species badge takes the card's accent hue: the home area's hue name.
function noteSnapshotSheetApplyHue(node, hue) {
  const value = String(hue || "").trim();
  if (!/^(?:aqua|blue|green|magenta|orange|red|violet|yellow)$/.test(value) || !node) return false;
  try {
    node.setAttribute?.("data-root-hue", value);
    node.style?.setProperty?.("--bob-property-card-accent", `var(--bob-area-${value}, var(--interactive-accent))`);
    return true;
  } catch (_) {
    return false;
  }
}
