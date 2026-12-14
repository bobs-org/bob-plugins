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

function beatsSheetJump(plugin, path, plan, stem) {
  const section = beatsSheetSectionOf(plan, stem);
  if (!section || section.parked || !section.heading) return false;
  try {
    return typeof cabinetBeatsJump === "function" ? cabinetBeatsJump(plugin, path, section) : false;
  } catch (_) {
    return false;
  }
}
