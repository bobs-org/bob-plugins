// Beats sheet model: where the sheet opens, which rows j/k walk, and the
// envelopes for place / later / cut. bob's plan is the authority; this layer
// never recomputes order or validity.
function beatsSheetPath(value) {
  return typeof albumReportPath === "function" ? albumReportPath(value) : String(value || "");
}

function beatsSheetActivePath(plugin, override = "") {
  if (override) return beatsSheetPath(override);
  try {
    if (typeof plugin?.recordCardActiveFilePath === "function") {
      return beatsSheetPath(plugin.recordCardActiveFilePath());
    }
  } catch (_) {}
  try {
    const view = typeof plugin?.getActiveMarkdownView === "function"
      ? plugin.getActiveMarkdownView()
      : plugin?.app?.workspace?.getActiveViewOfType?.(MarkdownView);
    if (view?.file?.path) return beatsSheetPath(view.file.path);
  } catch (_) {}
  try {
    const file = plugin?.app?.workspace?.activeLeaf?.view?.file;
    if (file?.path) return beatsSheetPath(file.path);
  } catch (_) {}
  return "";
}

function beatsSheetPlanForAlbumPath(plugin, path) {
  const album = plugin?.albumReport?.albumsByPath?.get?.(path)
    || plugin?.albumReportState?.()?.report?.albumsByPath?.get?.(path);
  return album ? beatsPlanForAlbum(album) : null;
}

function beatsSheetPlanForRecord(plugin, path) {
  const report = plugin?.albumReport || plugin?.albumReportState?.()?.report;
  const albums = Array.isArray(report?.albums) ? report.albums : [];
  for (const album of albums) {
    const plan = beatsPlanForAlbum(album);
    if (!plan) continue;
    for (const beat of plan.byStem.values()) {
      if (beatsSheetPath(beat.path) === path) return { plan, beat };
    }
  }
  return null;
}

function beatsSheetCaretSection(plugin, path, plan) {
  try {
    return typeof cabinetBeatsCaretSection === "function"
      ? cabinetBeatsCaretSection(plugin, path, plan, null)
      : null;
  } catch (_) {
    return null;
  }
}

// One opening: a bound post (caret's section), a record of that album, or
// the album note. Anything else is null so the command can refuse.
function beatsSheetResolve(plugin, options = {}) {
  const path = beatsSheetActivePath(plugin, options.path || "");
  if (!path) return null;
  const fromNote = beatsPlanForNote(plugin, path);
  if (fromNote) {
    const section = options.section || beatsSheetCaretSection(plugin, path, fromNote);
    const stem = options.stem && fromNote.byStem.has(options.stem) ? options.stem : "";
    return { plan: fromNote, notePath: path, sourcePath: path, section: stem ? null : section, stem, kind: "note" };
  }
  const fromAlbum = beatsSheetPlanForAlbumPath(plugin, path);
  if (fromAlbum) {
    return { plan: fromAlbum, notePath: fromAlbum.note, sourcePath: path, section: null, stem: "", kind: "album" };
  }
  const fromRecord = beatsSheetPlanForRecord(plugin, path);
  if (fromRecord) {
    return {
      plan: fromRecord.plan, notePath: fromRecord.plan.note, sourcePath: path,
      section: null, stem: fromRecord.beat.stem, kind: "record",
    };
  }
  return null;
}

function beatsSheetSections(plan) {
  return typeof beatsPlanSections === "function"
    ? beatsPlanSections(plan, { parked: true })
    : [...plan.sections];
}

function beatsSheetSectionOf(plan, stem) {
  for (const section of beatsSheetSections(plan)) {
    if (section.beats.some((beat) => beat.stem === stem)) return section;
  }
  return null;
}

function beatsSheetBeats(plan, query = "") {
  return beatsSheetSections(plan).flatMap((section) => (
    section.beats.filter((beat) => beatsMatchQuery(beat, query)).map((beat) => ({ beat, section }))
  ));
}

function beatsSheetShownStatus(beat, overlay) {
  const shown = overlay instanceof Map ? overlay.get(beat.stem) : overlay?.[beat.stem];
  if (shown && typeof shown === "object") return shown.status || beat.status;
  return shown || beat.status;
}

function beatsSheetReturnStatus(beat) {
  return beat.role ? "to_write" : "seed";
}

function beatsSheetToggleStatus(beat, parked, overlay) {
  const current = beatsSheetShownStatus(beat, overlay);
  if (current === parked) return beatsSheetReturnStatus(beat);
  return parked;
}

function beatsSheetPlaceStatus(beat, overlay) {
  return beatsSheetShownStatus(beat, overlay) === "placed" ? "to_write" : "placed";
}

function beatsSheetExpect(beat, overlay) {
  const entry = overlay instanceof Map ? overlay.get(beat.stem) : null;
  if (entry && typeof entry === "object" && entry.after) return entry.after;
  return beat.fingerprint || "";
}

function beatsSheetAnchorOf(plan, beat) {
  if (!beat) return null;
  if (beat.role === "anchor") return beat;
  if (beat.host) return plan.byStem.get(beat.host) || null;
  return null;
}

function beatsSheetToWriteFolds(plan, anchor, overlay) {
  const folds = Array.isArray(anchor?.carries) ? anchor.carries : [];
  return folds.filter((fold) => beatsSheetShownStatus(fold, overlay) === "to_write");
}

// P places the focused beat's anchor and every to-write fold. One record is
// a single write; more than one is a batch envelope. Empty means nothing
// left to place.
function beatsSheetPlaceAll(plan, beat, overlay) {
  const anchor = beatsSheetAnchorOf(plan, beat);
  if (!anchor) {
    return {
      kind: "single",
      stem: beat.stem,
      status: "placed",
      ops: [{ op: "field.set", field: "status", value: "placed" }],
      title: beat.title,
    };
  }
  const folds = beatsSheetToWriteFolds(plan, anchor, overlay);
  const placeAnchor = beatsSheetShownStatus(anchor, overlay) !== "placed";
  const targets = [...(placeAnchor ? [anchor] : []), ...folds];
  if (!targets.length) return { kind: "empty", title: anchor.title, count: 0, anchor };
  if (targets.length === 1 && targets[0].stem === beat.stem && beat.stem === anchor.stem) {
    return {
      kind: "single",
      stem: beat.stem,
      status: "placed",
      ops: [{ op: "field.set", field: "status", value: "placed" }],
      title: beat.title,
      count: 0,
      anchor,
    };
  }
  const expectRecords = {};
  const ops = [];
  const statuses = {};
  for (const row of targets) {
    expectRecords[row.stem] = beatsSheetExpect(row, overlay);
    ops.push({ op: "field.set", stem: row.stem, field: "status", value: "placed" });
    statuses[row.stem] = "placed";
  }
  return {
    kind: "batch",
    envelope: { schema_version: RECORD_UPDATE_SCHEMA_VERSION, expect_records: expectRecords, ops },
    stems: targets.map((row) => row.stem),
    statuses,
    title: anchor.title,
    count: folds.length,
    anchor,
  };
}

function beatsSheetPlacePrompt(gesture) {
  const title = gesture.title || "this beat";
  if (!gesture.count) return `Place ⚓ ${title}?`;
  const noun = gesture.count === 1 ? "to-write fold" : "to-write folds";
  return `Place ⚓ ${title} and ${gesture.count} ${noun}?`;
}

function beatsSheetOpening(plan, options = {}) {
  const listed = beatsSheetBeats(plan, "");
  const expanded = new Set();
  let focused = "";
  if (options.stem && plan.byStem.has(options.stem)) {
    focused = options.stem;
  } else if (options.section) {
    const section = listed.find((row) => row.section.value === options.section);
    focused = section?.beat.stem || "";
    expanded.add(options.section);
  }
  if (!focused) {
    const draft = listed.find((row) => row.beat.status === "to_write") || listed[0];
    focused = draft?.beat.stem || "";
  }
  const home = beatsSheetSectionOf(plan, focused);
  if (home) expanded.add(home.value);
  if (options.section) expanded.add(options.section);
  return { focused, expanded };
}

function beatsSheetMove(listed, focused, delta) {
  if (!listed.length) return focused;
  let index = listed.findIndex((row) => row.beat.stem === focused);
  if (index < 0) index = 0;
  index = (index + delta + listed.length) % listed.length;
  return listed[index].beat.stem;
}

function beatsSheetMoveSection(listed, focused, delta) {
  if (!listed.length) return focused;
  const current = listed.find((row) => row.beat.stem === focused)?.section.value;
  const values = [];
  for (const row of listed) {
    if (!values.includes(row.section.value)) values.push(row.section.value);
  }
  if (!values.length) return focused;
  let index = values.indexOf(current);
  if (index < 0) index = 0;
  index = (index + delta + values.length) % values.length;
  return listed.find((row) => row.section.value === values[index])?.beat.stem || focused;
}

function beatsSheetSnapshot(plugin, path) {
  try {
    const view = typeof proseNoteCardFindView === "function" ? proseNoteCardFindView(plugin, path) : null;
    const editor = view?.editor;
    if (!editor?.getCursor) return null;
    const cursor = editor.getCursor();
    let scroll = null;
    try { scroll = typeof editor.getScrollInfo === "function" ? editor.getScrollInfo() : null; } catch (_) {}
    return {
      path,
      line: Number.isInteger(cursor?.line) ? cursor.line : 0,
      ch: Number.isInteger(cursor?.ch) ? cursor.ch : 0,
      scroll,
    };
  } catch (_) {
    return null;
  }
}

function beatsSheetRestore(plugin, snapshot) {
  if (!snapshot?.path) return false;
  try {
    const view = typeof proseNoteCardFindView === "function" ? proseNoteCardFindView(plugin, snapshot.path) : null;
    const editor = view?.editor;
    if (!editor?.setCursor) return false;
    editor.setCursor({ line: snapshot.line, ch: snapshot.ch || 0 });
    if (snapshot.scroll && typeof editor.scrollTo === "function") {
      editor.scrollTo(snapshot.scroll.left, snapshot.scroll.top);
    } else if (typeof editor.scrollIntoView === "function") {
      editor.scrollIntoView({ from: { line: snapshot.line, ch: 0 }, to: { line: snapshot.line, ch: 0 } }, true);
    }
    return true;
  } catch (_) {
    return false;
  }
}

// Modal.close() refocuses the editor's bare DOM after onClose, and a caret this
// sheet just moved is lost to the first body line. Focusing through the editor
// keeps it, so the sheet then skips Obsidian's own restore.
function beatsSheetFocusNote(plugin, path) {
  try {
    const view = plugin?.app?.workspace?.activeLeaf?.view;
    if (!path || view?.file?.path !== path || typeof view.editor?.focus !== "function") return false;
    view.editor.focus();
    return true;
  } catch (_) {
    return false;
  }
}

function beatsSheetJump(plugin, path, plan, stem) {
  const section = beatsSheetSectionOf(plan, stem);
  if (!section || section.parked || !section.heading) return false;
  try {
    return typeof cabinetBeatsJump === "function" ? cabinetBeatsJump(plugin, path, section) : false;
  } catch (_) {
    return false;
  }
}

function beatsSheetPlanRows(plan) {
  const rows = [];
  const seen = new Set();
  for (const section of beatsSheetSections(plan)) {
    for (const beat of section.beats || []) {
      if (beat?.stem && !seen.has(beat.stem)) {
        seen.add(beat.stem);
        rows.push(beat);
      }
    }
  }
  for (const beat of [...(plan?.unsectioned || []), ...Object.values(plan?.parked || {}).flat()]) {
    if (beat?.stem && !seen.has(beat.stem)) {
      seen.add(beat.stem);
      rows.push(beat);
    }
  }
  return rows;
}

function beatsSheetBatchGesture(plan, rows, ops, title, doneText) {
  const unique = [];
  const seen = new Set();
  for (const beat of rows || []) {
    if (!beat?.stem || seen.has(beat.stem) || !beat.fingerprint) return null;
    seen.add(beat.stem);
    unique.push(beat);
  }
  if (!unique.length || !Array.isArray(ops) || !ops.length) return null;
  return {
    kind: "batch",
    envelope: {
      schema_version: RECORD_UPDATE_SCHEMA_VERSION,
      expect_records: Object.fromEntries(unique.map((beat) => [beat.stem, beat.fingerprint])),
      ops: ops.map((op) => ({ ...op })),
    },
    stems: unique.map((beat) => beat.stem),
    statuses: Object.fromEntries(unique.map((beat) => [beat.stem, beat.status || "seed"])),
    title: title || unique[0].title,
    doneText: doneText || "Updated the beat structure",
  };
}

function beatsSheetOrderPeers(plan, beat) {
  if (!beat || !["anchor", "fold"].includes(beat.role)) return [];
  return beatsSheetPlanRows(plan).filter((row) => {
    if (row.section !== beat.section || row.role !== beat.role) return false;
    if (beat.role === "anchor") return row.nested !== true;
    return String(row.host || "") === String(beat.host || "");
  });
}

function beatsSheetOrderGesture(plan, beat, delta) {
  const peers = beatsSheetOrderPeers(plan, beat);
  const index = peers.findIndex((row) => row.stem === beat?.stem);
  const next = index + (delta < 0 ? -1 : 1);
  if (index < 0 || next < 0 || next >= peers.length) return null;
  const target = peers[next];
  const place = delta < 0 ? { before: target.stem } : { after: target.stem };
  const verb = delta < 0 ? "before" : "after";
  return beatsSheetBatchGesture(plan, peers, [
    { op: "order.move", stem: beat.stem, ...place },
  ], beat.title, `Moved “${beat.title}” ${verb} “${target.title}”`);
}

function beatsSheetAnchorGesture(plan, beat) {
  if (!beat || !beat.fingerprint) return null;
  const ops = [];
  if (beat.role !== "anchor") ops.push({ op: "field.set", stem: beat.stem, field: "role", value: "anchor" });
  if (beat.role === "fold" || beat.host) ops.push({ op: "field.unset", stem: beat.stem, field: "host" });
  if (beat.status === "seed") ops.push({ op: "field.set", stem: beat.stem, field: "status", value: "to_write" });
  if (!ops.length) return null;
  return beatsSheetBatchGesture(plan, [beat], ops, beat.title, `Triage “${beat.title}” as an anchor`);
}

function beatsSheetHostCandidates(plan, beat) {
  if (!plan || !beat || typeof recordCardHostChoices !== "function") return [];
  return recordCardHostChoices(plan, beat, "").filter((candidate) => candidate.sameSection);
}

function beatsSheetHostGesture(plan, beat, hostStem) {
  const host = beatsSheetHostCandidates(plan, beat).find((row) => row.stem === hostStem);
  if (!host) return null;
  if (beat.role === "anchor") {
    const folds = Array.isArray(beat.carries) ? beat.carries : [];
    if (!folds.length) return null;
    const ops = folds.map((fold) => ({
      op: "field.set", stem: fold.stem, field: "host", value: `[[${plan.album.stem}/${host.stem}]]`,
    }));
    return beatsSheetBatchGesture(plan, folds, ops, beat.title,
      `Moved ${folds.length} fold${folds.length === 1 ? "" : "s"} from “${beat.title}” to “${host.title}”`);
  }
  if (beat.role !== "fold" && beat.status !== "seed") return null;
  const ops = [];
  if (beat.role !== "fold") ops.push({ op: "field.set", stem: beat.stem, field: "role", value: "fold" });
  ops.push({ op: "field.set", stem: beat.stem, field: "host", value: `[[${plan.album.stem}/${host.stem}]]` });
  if (beat.status === "seed") ops.push({ op: "field.set", stem: beat.stem, field: "status", value: "to_write" });
  const title = beat.role === "fold" ? `Re-hosted “${beat.title}” under “${host.title}”`
    : `Triaged “${beat.title}” as a fold under “${host.title}”`;
  return beatsSheetBatchGesture(plan, [beat], ops, beat.title, title);
}

function beatsSheetMoveSections(plan, beat) {
  return (plan?.sections || []).filter((section) => section.value !== beat?.section);
}

function beatsSheetMoveHosts(plan, beat, sectionValue) {
  if (!beat || !sectionValue) return [];
  return beatsSheetHostCandidates(plan, { ...beat, section: sectionValue });
}

function beatsSheetMoveGesture(plan, beat, sectionValue, hostStem = "") {
  const section = beatsSheetMoveSections(plan, beat).find((row) => row.value === sectionValue);
  if (!section) return null;
  const affected = beat.role === "anchor"
    ? [beat, ...(Array.isArray(beat.carries) ? beat.carries : [])]
    : [beat];
  const ops = affected.map((row) => ({
    op: "field.set", stem: row.stem, field: plan.sectionField || "section", value: section.value,
  }));
  if (beat.role === "fold") {
    const host = beatsSheetMoveHosts(plan, beat, section.value).find((row) => row.stem === hostStem);
    if (!host) return null;
    ops.push({ op: "field.set", stem: beat.stem, field: "host", value: `[[${plan.album.stem}/${host.stem}]]` });
  }
  return beatsSheetBatchGesture(plan, affected, ops, beat.title,
    `Moved “${beat.title}”${affected.length > 1 ? ` and ${affected.length - 1} carried fold${affected.length === 2 ? "" : "s"}` : ""} to ${section.name}`);
}

function beatsSheetCueGesture(plan, beat, cue) {
  if (!beat || !beat.fingerprint || /[\r\n]/.test(String(cue || ""))) return null;
  const value = String(cue || "").trim();
  const op = value
    ? { op: "field.set", stem: beat.stem, field: "placement", value }
    : { op: "field.unset", stem: beat.stem, field: "placement" };
  return beatsSheetBatchGesture(plan, [beat], [op], beat.title,
    value ? `Updated the cue for “${beat.title}”` : `Cleared the cue for “${beat.title}”`);
}

function beatsSheetArrangeMenu(plan, beat) {
  const peers = beatsSheetOrderPeers(plan, beat);
  const index = peers.findIndex((row) => row.stem === beat?.stem);
  const hostable = beat?.role === "anchor"
    ? Array.isArray(beat.carries) && beat.carries.length > 0
    : beat?.role === "fold" || beat?.status === "seed";
  return {
    canEarlier: index > 0 && peers.every((row) => Boolean(row.fingerprint)),
    canLater: index >= 0 && index < peers.length - 1 && peers.every((row) => Boolean(row.fingerprint)),
    canHost: Boolean(beat?.fingerprint && hostable && beatsSheetHostCandidates(plan, beat).length),
    canAnchor: Boolean(beat?.fingerprint && (beat.role !== "anchor" || beat.status === "seed")),
    canMove: Boolean(beat?.fingerprint && beatsSheetMoveSections(plan, beat).length),
    canCue: Boolean(beat?.fingerprint),
  };
}
