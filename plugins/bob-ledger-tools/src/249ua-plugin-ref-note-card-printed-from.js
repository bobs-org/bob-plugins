// Ref Card "Printed from" strip. On a reading copy whose subject has kept
// history, one line from the SnapshotService's cached `bob snapshots list`:
// `PRINTED FROM v6 · Dec 13 · 2 newer versions · Changes since`. Changes
// since opens that version's sheet on its comparison with the live note, so
// one key answers "has this passage changed since I annotated it?". Painting
// reads only the cache: it never starts bob, and with no history it shows
// nothing.
function refNoteCardPrintedFromDay(captured) {
  const date = typeof cabinetSnapshotsDate === "function" ? cabinetSnapshotsDate(captured) : null;
  if (!date) return "";
  try {
    return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
  } catch (_) {
    return date.toISOString().slice(0, 10);
  }
}

// Where the page this copy printed stands now: unchanged since this version
// (a track that an unrelated record edit didn't touch), newer versions
// kept since, or live edits not yet kept.
function refNoteCardPrintedFromStanding(subject, version, route) {
  const versions = Array.isArray(subject?.versions) ? subject.versions : [];
  const newer = versions.filter((item) => item.ordinal > version.ordinal).length;
  const live = subject?.live || null;
  const state = live?.targets?.[route] || null;
  const since = state?.unchangedSince ? versions.find((item) => item.id === state.unchangedSince) : null;
  if (state?.changed === false && since && since.ordinal <= version.ordinal) return "unchanged since";
  if (newer > 0) return `${newer} newer ${newer === 1 ? "version" : "versions"}`;
  if (state?.changed === true || (!state && live?.changed === true)) return "edited since";
  return "";
}

// The history a strip's sheet steps through: the subject's, filtered to an
// album page's own prints, in cabinetSnapshotsSubjectData's shape.
function refNoteCardPrintedFromData(subject, reading) {
  const target = subject.kind === "album" && reading?.target && reading.target !== subject.route ? reading.target : "";
  const versions = target
    ? subject.versions.filter((version) => version.readings.some((item) => item.target === target))
    : subject.versions;
  return Object.freeze({
    source: "service",
    path: target ? `${target}.md` : subject.subject,
    subject,
    kind: subject.kind,
    target,
    versions: Object.freeze([...versions]),
    live: subject.live || null,
  });
}

// The strip for one reference note, or null. Reads the service cache only.
function refNoteCardPrintedFromModel(plugin, path) {
  try {
    const key = typeof refNoteCardPath === "function" ? refNoteCardPath(path) : String(path || "");
    if (!key || typeof plugin?.snapshotServiceReading !== "function") return null;
    const hit = plugin.snapshotServiceReading(key);
    const subject = hit?.subject;
    const version = hit?.version;
    if (!subject || !version || !Number.isInteger(version.ordinal)) return null;
    const reading = hit.reading || null;
    const route = subject.kind === "album" && reading?.target ? reading.target : subject.route;
    const details = [refNoteCardPrintedFromDay(version.captured)];
    if (version.text === "not_kept") details.push("text not kept");
    else if (version.text === "damaged") details.push("damaged");
    else details.push(refNoteCardPrintedFromStanding(subject, version, route));
    const compare = version.text === "kept" && typeof snapshotVersionSheetAvailable === "function"
      && snapshotVersionSheetAvailable(plugin) && plugin.snapshotServiceCanCompare?.() === true;
    return Object.freeze({
      versionId: version.id,
      ordinal: version.ordinal,
      subject: subject.subject,
      route,
      details: Object.freeze(details.filter(Boolean)),
      compare,
      tooltip: `Printed from v${version.ordinal} of ${subject.subject}, kept ${typeof cabinetSnapshotsDateLabel === "function" ? cabinetSnapshotsDateLabel(version.captured) : version.captured}`,
    });
  } catch (_) {
    return null;
  }
}

function refNoteCardPrintedFromDigest(model) {
  if (!model) return "";
  try {
    return JSON.stringify([model.versionId, model.ordinal, model.subject, model.details, model.compare]);
  } catch (_) {
    return "printed-from";
  }
}

// The strip's text: `PRINTED FROM v6 · Dec 13 · 2 newer versions`.
function refNoteCardPrintedFromText(model) {
  return [`PRINTED FROM v${model.ordinal}`, ...model.details].join(" · ");
}

function refNoteCardPrintedFromEl(doc, model, options = {}) {
  try {
    if (!doc || !model) return null;
    const strip = doc.createElement("div");
    strip.setAttribute("class", "bob-ref-card-printed-from");
    strip.setAttribute("data-ref-printed-from", model.versionId);
    strip.setAttribute("title", model.tooltip);
    const kicker = doc.createElement("span");
    kicker.setAttribute("class", "bob-ref-card-printed-from-kicker");
    kicker.appendChild(doc.createTextNode("PRINTED FROM"));
    strip.appendChild(kicker);
    strip.appendChild(doc.createTextNode(" "));
    const version = doc.createElement("span");
    version.setAttribute("class", "bob-ref-card-printed-from-version");
    version.appendChild(doc.createTextNode(`v${model.ordinal}`));
    strip.appendChild(version);
    if (model.details.length) strip.appendChild(doc.createTextNode(` · ${model.details.join(" · ")}`));
    if (model.compare) {
      strip.appendChild(doc.createTextNode(" · "));
      const button = doc.createElement("button");
      button.setAttribute("type", "button");
      button.setAttribute("class", "bob-ref-card-printed-from-changes");
      button.setAttribute("aria-label", `Changes since v${model.ordinal}: compare it with the live note`);
      button.appendChild(doc.createTextNode("Changes since"));
      button.addEventListener?.("click", (event) => {
        try { event?.preventDefault?.(); } catch (_) {}
        try { options.onOpenPrintedFrom?.(event); } catch (_) {}
      });
      strip.appendChild(button);
    }
    return strip;
  } catch (_) {
    return null;
  }
}

class BobLedgerToolsRefNoteCardPrintedFromMixin {
  refNoteCardPrintedFrom(path) {
    return refNoteCardPrintedFromModel(this, path);
  }

  // Opens the version this copy printed from, on Changes since. Reads the
  // cache again, so a strip painted before a refresh opens current history.
  refNoteCardOpenPrintedFrom(path) {
    try {
      const hit = this.snapshotServiceReading?.(refNoteCardPath(path));
      if (!hit?.subject || !hit.version || hit.version.text !== "kept") return false;
      const data = refNoteCardPrintedFromData(hit.subject, hit.reading);
      return snapshotVersionOpen(this, data, hit.version, { view: "since" });
    } catch (_) {
      return false;
    }
  }

  // A new list can move a strip (a newer version, a live edit); the cards'
  // signatures keep every unmoved card as it is.
  refNoteCardPrintedFromBind() {
    if (typeof this.refNoteCardPrintedFromRelease === "function") return false;
    try {
      if (typeof this.snapshotServiceSubscribe !== "function") return false;
      this.refNoteCardPrintedFromRelease = this.snapshotServiceSubscribe((_state, reason) => {
        if (reason === "report") this.scheduleRefNoteCardRefresh?.();
      });
      return true;
    } catch (_) {
      this.refNoteCardPrintedFromRelease = null;
      return false;
    }
  }

  refNoteCardPrintedFromUnbind() {
    try { this.refNoteCardPrintedFromRelease?.(); } catch (_) {}
    this.refNoteCardPrintedFromRelease = null;
  }
}
