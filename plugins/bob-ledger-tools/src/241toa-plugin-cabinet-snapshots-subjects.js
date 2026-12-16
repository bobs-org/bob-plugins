// Snapshots cabinet model for every eligible card but Prose (which keeps Bob
// Prose's own history). The shared SnapshotService's cached `snapshots_v1`
// list owns every version, reading copy, and drift; this reads that cache and
// the reference notes' cached frontmatter only, so it never spawns bob.
// An album is one subject: its card lists the whole history, and a track or
// record card lists only the versions that printed that page.
const CABINET_SNAPSHOTS_SUBJECT_SPECIES = Object.freeze(["album", "track", "record", "project", "area", "notebook"]);
const CABINET_SNAPSHOTS_TARGET_SPECIES = Object.freeze(["track", "record"]);
const CABINET_SNAPSHOTS_OPTION_WORDS = Object.freeze({ closed: "closed tasks", show_hidden: "hidden notes", plain: "plain" });

function cabinetSnapshotsOptionWord(option) {
  if (typeof option !== "string" || !option) return "";
  if (Object.prototype.hasOwnProperty.call(CABINET_SNAPSHOTS_OPTION_WORDS, option)) return CABINET_SNAPSHOTS_OPTION_WORDS[option];
  if (option.startsWith("section:")) {
    const name = option.slice("section:".length).trim();
    if (name) return `§ ${name}`;
  }
  return option;
}
// bob's member change words, in bob's own order (`2 new · 5 edited`).
const CABINET_SNAPSHOTS_MEMBER_WORDS = Object.freeze([
  ["added", "new", "+"], ["edited", "edited", "✎"], ["moved", "moved", "⇄"], ["removed", "removed", "−"],
]);

function cabinetSnapshotsServiceSubject(plugin, path) {
  try {
    return typeof plugin?.snapshotServiceSubject === "function" ? plugin.snapshotServiceSubject(path) || null : null;
  } catch (_) {
    return null;
  }
}

// The history one card shows, or null when the card gets no cabinet. With no
// species (a paint key) the path alone decides: the subject's own note shows
// it all, and a page inside an album's folder shows its own prints.
function cabinetSnapshotsSubjectData(plugin, path, species = "") {
  try {
    const notePath = cabinetSnapshotsPath(path);
    if (!notePath || !/\.md$/i.test(notePath)) return null;
    const kind = String(species || "");
    if (kind && !CABINET_SNAPSHOTS_SUBJECT_SPECIES.includes(kind)) return null;
    const subject = cabinetSnapshotsServiceSubject(plugin, notePath);
    if (!subject || !Array.isArray(subject.versions) || !subject.versions.length) return null;
    const route = notePath.replace(/\.md$/i, "");
    let target = "";
    if (subject.subject === notePath) {
      if (CABINET_SNAPSHOTS_TARGET_SPECIES.includes(kind) || subject.kind === "prose") return null;
      if (kind && (kind === "album") !== (subject.kind === "album")) return null;
    } else {
      if (subject.kind !== "album" || !route.startsWith(`${subject.route}/`)) return null;
      if (kind && !CABINET_SNAPSHOTS_TARGET_SPECIES.includes(kind)) return null;
      target = route;
    }
    const versions = target
      ? subject.versions.filter((version) => version.readings.some((reading) => reading.target === target))
      : subject.versions;
    if (!versions.length) return null;
    return Object.freeze({
      source: "service",
      path: notePath,
      subject,
      kind: subject.kind,
      target,
      versions: Object.freeze([...versions]),
      live: subject.live || null,
    });
  } catch (_) {
    return null;
  }
}

function cabinetSnapshotsCount(value, singular, plural) {
  return `${new Intl.NumberFormat().format(value)} ${value === 1 ? singular : plural}`;
}

// `76 records`, `12 open`, `1,435 words`, or "" when bob gave no count.
function cabinetSnapshotsMeasureText(measure) {
  if (!measure || !Number.isInteger(measure.value) || measure.value < 0) return "";
  if (measure.unit === "words") return cabinetSnapshotsCount(measure.value, "word", "words");
  if (measure.unit === "records") return cabinetSnapshotsCount(measure.value, "record", "records");
  if (measure.unit === "open_tasks") return `${new Intl.NumberFormat().format(measure.value)} open`;
  return `${new Intl.NumberFormat().format(measure.value)} ${String(measure.unit).replace(/_/g, " ")}`;
}

// `2 new · 5 edited`, or compact `+2 ✎5` for a row. "" when nothing changed.
function cabinetSnapshotsMembersText(members, { compact = false } = {}) {
  if (!members || typeof members !== "object") return "";
  const parts = [];
  for (const [key, word, glyph] of CABINET_SNAPSHOTS_MEMBER_WORDS) {
    const count = members[key];
    if (!Number.isInteger(count) || count <= 0) continue;
    parts.push(compact ? `${glyph}${count}` : `${count} ${word}`);
  }
  return parts.join(compact ? " " : " · ");
}

// A row's change since the version before: an album's record changes, else
// its measure's delta (`edited` when the count held).
function cabinetSnapshotsRowChange(version) {
  const members = cabinetSnapshotsMembersText(version?.members, { compact: true });
  if (members) return members;
  return cabinetSnapshotsDelta(version?.measure?.delta);
}

function cabinetSnapshotsLatestMeasured(versions) {
  return [...(versions || [])].reverse().find((version) => version?.measure && Number.isInteger(version.measure.value)) || null;
}

// The live note's drift since the latest version, in the kind's own units.
function cabinetSnapshotsLiveDrift(data) {
  const live = data?.live;
  if (!live || live.changed !== true) return "";
  const members = cabinetSnapshotsMembersText(live.members);
  if (members) return members;
  const unit = cabinetSnapshotsLatestMeasured(data.subject?.versions || data.versions)?.measure?.unit || "";
  const delta = live.measureDelta;
  if (unit === "words") return cabinetSnapshotsDelta(delta, { word: true }) || "edited";
  if (unit === "open_tasks" && Number.isInteger(delta) && delta !== 0) {
    return `${new Intl.NumberFormat().format(Math.abs(delta))} ${delta < 0 ? "fewer" : "more"}`;
  }
  if (unit === "records" && Number.isInteger(delta) && delta !== 0) {
    return `${delta > 0 ? "+" : "−"}${cabinetSnapshotsCount(Math.abs(delta), "record", "records")}`;
  }
  return "edited";
}

// The page a reading copy printed, named for a chip or header: `Album` for
// the album itself, else the page's title, else its file name.
function cabinetSnapshotsTargetName(plugin, subject, target) {
  const route = String(target || "");
  if (!route) return "";
  if (subject && route === subject.route) return subject.kind === "album" ? "Album" : "";
  try {
    const file = plugin?.app?.vault?.getAbstractFileByPath?.(`${route}.md`);
    const frontmatter = file ? plugin.app.metadataCache?.getFileCache?.(file)?.frontmatter : null;
    const title = typeof frontmatter?.title === "string" ? frontmatter.title.trim() : "";
    if (title) return title;
  } catch (_) {}
  const leaf = route.split("/").pop() || route;
  return leaf.replace(/[_-]+/g, " ").trim().replace(/^\p{Ll}/u, (letter) => letter.toUpperCase()) || leaf;
}

// Closed header for a subject's own card: `v7 · 3h ago · 76 records · 2 new ·
// 5 edited`, `v3 · 2h ago · 12 open · 4 fewer`, or `v2 · 1d ago · +12 words`.
function cabinetSnapshotsSubjectSummary(data, now = Date.now()) {
  const latest = data?.versions?.[data.versions.length - 1];
  if (!latest) return "";
  const parts = [`v${latest.ordinal}`, cabinetSnapshotsAgeLabel(latest.captured, now)];
  const measured = cabinetSnapshotsLatestMeasured(data.versions);
  if (measured && measured.measure.unit !== "words") {
    const drift = data.live?.changed === true && Number.isInteger(data.live.measureDelta) ? data.live.measureDelta : 0;
    const shown = cabinetSnapshotsMeasureText({ ...measured.measure, value: Math.max(0, measured.measure.value + drift) });
    if (shown) parts.push(shown);
  }
  const drift = cabinetSnapshotsLiveDrift(data);
  if (drift) parts.push(drift);
  return parts.join(" · ");
}

// Closed header for a track or record card: this page's own records since
// the version bob compared it with (`Close · 1 edited since v6`).
function cabinetSnapshotsTargetSummary(plugin, data, now = Date.now()) {
  const name = cabinetSnapshotsTargetName(plugin, data.subject, data.target);
  const all = data.subject?.versions || data.versions;
  const state = data.live?.targets?.[data.target] || null;
  let tail = "";
  if (state && state.changed === false) {
    const since = state.unchangedSince ? all.find((version) => version.id === state.unchangedSince) : null;
    tail = since ? `${name} unchanged since v${since.ordinal}` : `${name} unchanged`;
  } else if (state && state.changed === true) {
    const members = cabinetSnapshotsMembersText(state.members);
    const compared = [...all].reverse().find((version) => version.store && version.text === "kept");
    const since = compared ? `since v${compared.ordinal}` : "";
    if (members) {
      tail = `${name} · ${members}${since ? ` ${since}` : ""}`;
    } else {
      tail = since ? `${name} changed ${since}` : `${name} changed`;
    }
  } else {
    const latest = data.versions[data.versions.length - 1];
    tail = `${name} printed from v${latest.ordinal} · ${cabinetSnapshotsAgeLabel(latest.captured, now)}`;
  }
  return `album history · ${tail}`;
}

function cabinetSnapshotsCardSummary(plugin, data, now = Date.now()) {
  return data?.target ? cabinetSnapshotsTargetSummary(plugin, data, now) : cabinetSnapshotsSubjectSummary(data, now);
}

// One reading copy's chip. The reference's cached frontmatter is the live
// answer; bob's `status` stands in until Obsidian has cached it.
function cabinetSnapshotsReadingChip(plugin, reading) {
  const path = cabinetSnapshotsPath(reading?.path);
  if (!path) return null;
  try {
    const file = plugin?.app?.vault?.getAbstractFileByPath?.(path);
    if (!file) return { path: "", label: "not here yet", title: `Reading copy ${path} has not synced to this host` };
    const frontmatter = plugin.app.metadataCache?.getFileCache?.(file)?.frontmatter;
    if (frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter)) {
      const count = [frontmatter.comment_count, frontmatter.comments_count, frontmatter.notes_count, frontmatter.highlights_count]
        .find((value) => Number.isInteger(value) && value >= 0);
      return cabinetSnapshotsStatusChip(path, frontmatter.status, Number.isInteger(count) ? count : 0);
    }
    return cabinetSnapshotsStatusChip(path, reading.status, null);
  } catch (_) {
    return { path: "", label: "not here yet", title: `Reference details for ${path} are unavailable` };
  }
}

// True while the SnapshotService is printing this version's reading copy.
function cabinetSnapshotsServicePrinting(plugin, path, version) {
  try {
    return Boolean(version?.id && plugin?.snapshotServicePrinting?.(path)?.includes?.(version.id));
  } catch (_) {
    return false;
  }
}

// The reading copies a row shows: on a track or record card, only that page's.
function cabinetSnapshotsRowReadings(data, version) {
  const readings = Array.isArray(version?.readings) ? version.readings : [];
  return data?.target ? readings.filter((reading) => reading.target === data.target) : readings;
}

// Every chip on one row. The album card names each copy's page
// (`Close ✓ 31 notes`); a non-default print names its options.
function cabinetSnapshotsVersionChips(plugin, data, version) {
  const chips = [];
  const named = !data?.target && data?.kind === "album";
  for (const reading of cabinetSnapshotsRowReadings(data, version)) {
    const chip = cabinetSnapshotsReadingChip(plugin, reading);
    if (!chip) continue;
    const pieces = [];
    if (named) pieces.push(cabinetSnapshotsTargetName(plugin, data.subject, reading.target));
    const options = (reading.options || []).map((option) => cabinetSnapshotsOptionWord(option)).filter(Boolean).join(", ");
    if (options) pieces.push(options);
    const prefix = pieces.filter(Boolean).join(" · ");
    chips.push({
      ...chip,
      label: prefix ? `${prefix} ${chip.label}` : chip.label,
      title: prefix ? `${prefix}: ${chip.title}` : chip.title,
      target: reading.target,
    });
  }
  if (version?.text === "kept" && cabinetSnapshotsServicePrinting(plugin, data?.path, version)) {
    chips.push({ path: "", label: "printing…", title: "The reading copy is being made now", target: "" });
  }
  if (chips.length) return chips;
  if (version?.text === "not_kept") return [{ path: "", label: "text not kept", title: "This reading copy has no saved source text", target: "" }];
  if (version?.text === "damaged") return [{ path: "", label: "damaged", title: "Bob could not verify this saved text", target: "" }];
  if (version?.pending === "queued") {
    return [{ path: "", label: "waiting to file", title: "The PDF is queued on this host. Its reading task appears when it is filed.", target: "" }];
  }
  if (version?.pending === "elsewhere") {
    return [{ path: "", label: "not here yet", title: "Another host made this reading copy. Its reference hasn't synced here.", target: "" }];
  }
  return version?.mode === "reading"
    ? [{ path: "", label: "no reading copy", title: "A reading copy was requested but was not filed", target: "" }]
    : [{ path: "", label: "md only", title: "Saved Markdown only", target: "" }];
}

// A kept version with no reading copy, and none on its way, can have one
// made: the subject's own page, through `bob snapshots keep -s`.
function cabinetSnapshotsServiceRowAction(plugin, data, version) {
  if (data?.target || version?.text !== "kept" || version.pending || version.readings?.length) return null;
  if (typeof plugin?.snapshotServiceRetry !== "function" || plugin.snapshotServiceAvailable?.() !== true) return null;
  if (cabinetSnapshotsServicePrinting(plugin, data.path, version)) return null;
  return version.mode === "reading"
    ? { kind: "retry", label: "Retry", title: `Retry the reading copy for v${version.ordinal}` }
    : { kind: "create-reading", label: "Create reading task", title: `Create a reading task for v${version.ordinal}` };
}

// True when ＋ Snapshot can open the Snapshot sheet on this card's note.
function cabinetSnapshotsCanOpenSheet(plugin, path) {
  try {
    return typeof plugin?.openProseSnapshotSheet === "function"
      && typeof plugin.proseSnapshotSheetEligible === "function"
      && plugin.proseSnapshotSheetEligible(path) === true;
  } catch (_) {
    return false;
  }
}

// A track or record card's drift is its own page's: an edit to an unrelated
// record moves the album card but leaves this key (and this card) alone.
function cabinetSnapshotsTargetLiveKey(data) {
  const state = data.live?.targets?.[data.target] || null;
  const all = data.subject?.versions || [];
  const since = state?.unchangedSince ? all.find((version) => version.id === state.unchangedSince) : null;
  const compared = state?.changed === true
    ? [...all].reverse().find((version) => version.store && version.text === "kept") : null;
  return [state ? state.changed : null, since?.ordinal || 0, compared?.ordinal || 0, state?.members || null, state?.measure || null];
}

function cabinetSnapshotsSubjectPaintKey(plugin, data) {
  return JSON.stringify([
    "service", data.kind, data.target, data.target ? cabinetSnapshotsTargetLiveKey(data) : data.live,
    data.target ? cabinetSnapshotsTargetName(plugin, data.subject, data.target) : "",
    data.versions.map((version) => [
      version.id, version.ordinal, version.captured, version.label, version.measure, version.members,
      version.mode, version.text, version.pending,
      cabinetSnapshotsVersionChips(plugin, data, version).map((chip) => [chip.label, chip.path]),
      cabinetSnapshotsServiceRowAction(plugin, data, version)?.kind || "",
    ]),
    cabinetSnapshotsCanOpenSheet(plugin, data.path),
  ]);
}

// Every reference path this card's chips read, so a status edit repaints it.
function cabinetSnapshotsSubjectReferences(data) {
  const paths = new Set();
  for (const version of data?.versions || []) {
    for (const reading of cabinetSnapshotsRowReadings(data, version)) {
      const path = cabinetSnapshotsPath(reading.path);
      if (path) paths.add(path);
    }
    const reference = cabinetSnapshotsPath(version.reference);
    if (reference) paths.add(reference);
  }
  return paths;
}
