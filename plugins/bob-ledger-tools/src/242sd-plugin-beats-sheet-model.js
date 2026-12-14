// Beats sheet model: where the sheet opens, which rows j/k walk, and how it
// gets back to the post. What each key writes is in the gesture fragment.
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

function beatsSheetToggleStatus(beat, parked) {
  if (beat.status !== parked) return parked;
  return beat.role ? "to_write" : "seed";
}

function beatsSheetPlaceStatus(beat) {
  return beat.status === "placed" ? "to_write" : "placed";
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

// Where Enter goes: the beat's section in the post. A parked beat goes to the
// section it was written for.
function beatsSheetJumpSection(plan, stem) {
  const section = beatsSheetSectionOf(plan, stem);
  if (section && !section.parked) return section.heading ? section : null;
  const value = plan?.byStem.get(stem)?.section;
  return plan?.sections.find((row) => row.value === value) || null;
}

function beatsSheetJump(plugin, path, plan, stem) {
  const section = beatsSheetJumpSection(plan, stem);
  return section ? cabinetBeatsJump(plugin, path, section) : false;
}

// The post may be behind a record, in another pane, or not open at all.
async function beatsSheetRevealNote(plugin, path, sourcePath) {
  const workspace = plugin?.app?.workspace;
  try {
    if (workspace?.activeLeaf?.view?.file?.path === path) return true;
    const leaf = proseNoteCardFindView(plugin, path)?.leaf;
    if (leaf && typeof workspace.setActiveLeaf === "function") {
      if (typeof workspace.revealLeaf === "function") await workspace.revealLeaf(leaf);
      workspace.setActiveLeaf(leaf, { focus: true });
      return true;
    }
    return (await plugin.homeCardOpenPath?.(path, sourcePath))?.ok !== false;
  } catch (_) {
    return false;
  }
}
