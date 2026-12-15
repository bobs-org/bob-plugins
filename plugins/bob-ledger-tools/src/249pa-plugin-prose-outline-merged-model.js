// Merged Outline model (bob-cli-y7 merged-outline). When bob advertises
// `prose_align_v1` and a ready album feeds the note, the Prose Card's Outline
// joins two caches into one list in document order:
//
// - Bob Prose's live outline snapshot: the open buffer's headings, words,
//   summaries, and lines.
// - bob's album report for the saved file: sections, `unmatched_headings`,
//   `insert_line`, and beat counts.
//
// The join pairs a heading with a section by heading words
// (`beatsHeadingWords`, which match bob's byte for byte). Line numbers are only
// used to order rows, never to say which section a heading is. Nothing here
// spawns bob, reads the vault, or writes. Without the capability or a ready
// binding there is no model, and the card keeps today's layout exactly.
const PROSE_OUTLINE_MERGED_CAPABILITY = "prose_align_v1";
// The last live outline whose join agreed with bob's report, by note path.
const proseOutlineMergedSources = new Map();

function proseOutlineMergedCapable(report) {
  const capabilities = Array.isArray(report?.capabilities) ? report.capabilities : [];
  return capabilities.includes(PROSE_OUTLINE_MERGED_CAPABILITY) && capabilities.includes(BEATS_CAPABILITY);
}

// The decoded plan a merged Outline paints from, or null for today's layout.
function proseOutlineMergedPlan(plugin, path) {
  if (!proseOutlineMergedCapable(plugin?.albumReport)) return null;
  return beatsPlanForNote(plugin, proseNoteCardPath(path));
}

function proseOutlineMergedActive(plugin, path) {
  return proseOutlineMergedPlan(plugin, path) !== null;
}

// `{ text, title }` when a capable bob holds the binding that names this note,
// else null. A held binding never shows its beats, so it never shows zeros.
function proseOutlineMergedHeld(plugin, path) {
  const report = plugin?.albumReport;
  const key = proseNoteCardPath(path);
  if (!key || !proseOutlineMergedCapable(report) || beatsPlanForNote(plugin, key)) return null;
  const titles = [];
  for (const album of Array.isArray(report.albums) ? report.albums : []) {
    const prose = album?.prose;
    if (!beatsObject(prose) || prose.state !== "held" || typeof prose.note !== "string") continue;
    if (albumReportPath(prose.note) === key) titles.push(beatsText(album.title) || String(album.stem || ""));
  }
  if (!titles.length) return null;
  const named = titles.map((title) => `“${title}”`).join(" and ");
  return {
    text: "⚠ held",
    title: `Bob can't use the binding from ${named} yet, so this Outline shows no beats. Run bob albums check for the reason.`,
  };
}

// One heading, from the live snapshot or the report. `line` is 1-based.
function proseOutlineMergedEntry(spec) {
  return {
    index: spec.index ?? -1,
    source: spec.source || null,
    title: spec.title || "",
    words: spec.words ?? beatsHeadingWords(spec.title),
    number: spec.number || "",
    line: beatsPositive(spec.line),
    depth: Number.isInteger(spec.depth) && spec.depth > 0 ? spec.depth : 1,
    wordCount: typeof spec.wordCount === "number" && Number.isFinite(spec.wordCount) ? spec.wordCount : null,
    stub: spec.stub === true,
    summary: spec.summary || "",
  };
}

// The open buffer's headings from Bob Prose, or null when it has none to give.
function proseOutlineMergedLiveSource(snapshot) {
  if (!snapshot || snapshot.status !== "ready" || !beatsObject(snapshot.outline)) return null;
  const outline = snapshot.outline;
  if (!Array.isArray(outline.sections)) return null;
  const numbering = snapshot.numbering === true || (snapshot.numbering == null && outline.numbering === true);
  const stubs = proseNoteCardLeafStubIndices(outline.sections);
  const entries = [];
  outline.sections.forEach((section, index) => {
    if (!beatsObject(section)) return;
    entries.push(proseOutlineMergedEntry({
      index,
      source: section,
      title: typeof section.title === "string" ? section.title : "",
      number: numbering && typeof section.number === "string" ? section.number : "",
      line: section.line,
      depth: section.depth,
      wordCount: section.words,
      stub: stubs.has(index),
      summary: proseNoteCardSectionSummary(section),
    }));
  });
  const preamble = beatsObject(outline.preamble) ? outline.preamble : null;
  return {
    live: true,
    entries,
    preamble: preamble ? {
      line: beatsPositive(preamble.line),
      words: typeof preamble.words === "number" && Number.isFinite(preamble.words) ? preamble.words : null,
    } : null,
  };
}

// The saved file's headings, from bob's report alone: matched sections and
// unmatched headings by line. Used before Bob Prose has read the buffer, and
// while the buffer and the report disagree. No word counts.
function proseOutlineMergedReportSource(plan) {
  const entries = [];
  const lines = new Set();
  const add = (text, line, depth) => {
    if (!line || lines.has(line)) return;
    lines.add(line);
    const split = beatsStripSectionNumber(String(text || ""));
    entries.push(proseOutlineMergedEntry({
      title: beatsText(split.rest) || beatsText(text),
      words: beatsHeadingWords(text),
      number: split.token || "",
      line,
      depth: depth + 1,
    }));
  };
  for (const section of plan.sections) {
    if (section.heading?.state === "matched") add(section.heading.text, section.heading.line, section.depth);
  }
  for (const row of plan.unmatched) add(row.text, row.line, row.depth ?? 0);
  entries.sort((a, b) => a.line - b.line);
  const preamble = plan.sections.find((section) => section.heading?.state === "preamble");
  return {
    live: false,
    entries,
    preamble: preamble?.heading?.line ? { line: preamble.heading.line, words: null } : null,
  };
}

function proseOutlineMergedRollup(sections, at) {
  const own = sections[at];
  let placed = 0;
  let active = 0;
  for (let next = at + 1; next < sections.length && sections[next].depth > own.depth; next += 1) {
    placed += sections[next].placed;
    active += sections[next].active;
  }
  return active > 0 ? { placed, active } : null;
}

// The heading a missing section would get: the level its matched siblings
// use (else its parent's plus one), and its label without the icon. Bob
// Prose numbers it on the next format, so the skeleton carries no number.
function proseOutlineMergedSkeleton(sections, at) {
  const section = sections[at];
  const words = String(section.name || "").replace(/^[^\p{L}\p{N}]+/u, "").trim();
  if (!words) return "";
  let level = null;
  for (const other of sections) {
    if (other !== section && other.depth === section.depth && other.heading?.level) {
      level = other.heading.level;
      break;
    }
  }
  if (!level) {
    for (let back = at - 1; back >= 0; back -= 1) {
      if (sections[back].depth >= section.depth) continue;
      if (sections[back].heading?.level) level = sections[back].heading.level + 1;
      break;
    }
  }
  level = Math.min(6, level || section.depth + 2);
  return `${"#".repeat(level)} ${words}`;
}

function proseOutlineMergedMeasure(entry) {
  if (!entry) return "";
  return entry.stub ? "to write" : proseNoteCardWordLabel(entry.wordCount);
}

function proseOutlineMergedSectionRow(sections, at, kind, depth) {
  const section = sections[at];
  return {
    key: `s:${section.value}`,
    kind,
    value: section.value,
    depth,
    section,
    counts: { placed: section.placed, active: section.active },
    rollup: section.active === 0 ? proseOutlineMergedRollup(sections, at) : null,
  };
}

// Pairs headings with sections and lays the rows out in document order:
// `{ rows, stale, sections }`. `stale` means the buffer and bob's report
// disagree, which a save and the next report settle.
function proseOutlineMergedJoin(plan, source) {
  const sections = plan.sections;
  const entries = source.entries;
  const owner = entries.map(() => -1);
  const entryOf = new Map();
  const lostTo = new Map();
  const unpaired = [];
  let stale = false;
  sections.forEach((section, at) => {
    if (section.heading?.state !== "matched") return;
    const words = beatsHeadingWords(section.heading.text);
    let lost = -1;
    for (let index = 0; index < entries.length; index += 1) {
      if (entries[index].words !== words) continue;
      if (owner[index] < 0) {
        owner[index] = at;
        entryOf.set(at, index);
        return;
      }
      if (lost < 0) lost = index;
    }
    if (lost >= 0) lostTo.set(at, lost);
    else {
      // The saved note has this heading and the buffer does not.
      stale = true;
      unpaired.push(at);
    }
  });
  const unmatched = new Map();
  for (const row of plan.unmatched) if (!unmatched.has(row.words)) unmatched.set(row.words, row);
  const held = new Set(entries.filter((_, index) => owner[index] >= 0).map((entry) => entry.words));
  if (source.live) {
    for (const words of unmatched.keys()) {
      if (!entries.some((entry) => entry.words === words)) stale = true;
    }
  }

  const before = new Map();
  const after = new Map();
  const tail = [];
  sections.forEach((section, at) => {
    if (section.heading?.state !== "missing") return;
    const insert = section.heading.insertLine;
    const anchor = insert
      ? sections.findIndex((other) => other.heading?.state === "matched" && other.heading.line === insert)
      : -1;
    const index = anchor >= 0 ? entryOf.get(anchor) : undefined;
    if (index === undefined) tail.push(at);
    else before.set(index, [...(before.get(index) || []), at]);
  });
  for (const [at, index] of lostTo) after.set(index, [...(after.get(index) || []), at]);

  const rows = [];
  const preambleAt = sections.findIndex((section) => section.heading?.state === "preamble");
  if (preambleAt >= 0 || (source.preamble?.words || 0) > 0) {
    const row = preambleAt >= 0
      ? proseOutlineMergedSectionRow(sections, preambleAt, "preamble", 1)
      : { key: "preamble", kind: "preamble", value: null, depth: 1, section: null, counts: null, rollup: null };
    rows.push({
      ...row,
      title: "¶ Intro",
      line: source.preamble?.line || (preambleAt >= 0 ? sections[preambleAt].heading.line : null),
      words: null,
      measure: source.preamble ? proseNoteCardWordLabel(source.preamble.words) : "",
    });
  }
  const albumOnly = (at) => {
    const section = sections[at];
    const anchor = sections.findIndex((other) => other.heading?.state === "matched"
      && other.heading.line === section.heading.insertLine);
    const anchorEntry = anchor >= 0 ? entries[entryOf.get(anchor)] : null;
    return {
      ...proseOutlineMergedSectionRow(sections, at, "album-only", section.depth + 1),
      title: section.name,
      line: anchorEntry?.line || null,
      words: anchorEntry?.words ?? null,
      measure: "",
      skeleton: proseOutlineMergedSkeleton(sections, at),
    };
  };
  entries.forEach((entry, index) => {
    for (const at of before.get(index) || []) rows.push(albumOnly(at));
    const base = { title: entry.title, number: entry.number, summary: entry.summary, line: entry.line,
      words: entry.words, measure: proseOutlineMergedMeasure(entry), entry };
    if (owner[index] >= 0) {
      rows.push({ ...proseOutlineMergedSectionRow(sections, owner[index], "matched", entry.depth), ...base });
    } else if (held.has(entry.words)) {
      rows.push({ key: `d:${entry.line || index}`, kind: "duplicate", value: null, depth: entry.depth,
        section: null, counts: null, rollup: null, ...base });
    } else {
      const known = unmatched.get(entry.words) || null;
      if (source.live && !known) stale = true;
      rows.push({ key: `h:${entry.line || index}`, kind: "post-only", value: null, depth: entry.depth,
        section: null, counts: null, rollup: null, align: known ? { action: known.action, item: known.item } : null,
        ...base });
    }
    for (const at of after.get(index) || []) {
      rows.push({
        ...proseOutlineMergedSectionRow(sections, at, "ambiguous", entry.depth),
        title: sections[at].name, line: entry.line, words: entry.words, measure: "",
      });
    }
  });
  for (const at of [...tail, ...unpaired]) rows.push(albumOnly(at));
  if (plan.unsectioned.length) {
    rows.push({
      key: "unsectioned", kind: "unsectioned", value: BEATS_UNSECTIONED, depth: 1, title: "No section",
      section: beatsUnsectionedSection(plan), counts: { placed: 0, active: plan.unsectioned.length },
      rollup: null, line: null, words: null, measure: "",
    });
  }
  return { rows, stale, sections: entries.length };
}

function proseOutlineMergedSignature(plan, join, flags) {
  const rows = join.rows.map((row) => [
    row.key, row.kind, row.depth, row.number || "", row.title, row.summary || "", row.line,
    row.measure || "", row.counts ? `${row.counts.placed}/${row.counts.active}` : "",
    row.rollup ? `${row.rollup.placed}/${row.rollup.active}` : "", row.skeleton || "",
  ]);
  return beatsDigest(JSON.stringify([plan.digest, flags, rows]));
}

// The merged Outline for one note, or null for today's layout. `snapshot` is
// Bob Prose's; `pending` says one is still on its way.
function proseOutlineMergedModel(plugin, path, snapshot, options = {}) {
  try {
    const key = proseNoteCardPath(path);
    const plan = proseOutlineMergedPlan(plugin, key);
    if (!plan) return null;
    const live = proseOutlineMergedLiveSource(snapshot);
    let join = live ? proseOutlineMergedJoin(plan, live) : null;
    let stale = Boolean(join?.stale);
    if (join && !stale) proseOutlineMergedSources.set(key, live);
    if (stale) {
      // Keep the last usable rows: the last buffer bob agreed with, against
      // today's plan, else the saved file's own headings.
      const last = proseOutlineMergedSources.get(key);
      const again = last ? proseOutlineMergedJoin(plan, last) : null;
      join = again && !again.stale ? again : proseOutlineMergedJoin(plan, proseOutlineMergedReportSource(plan));
    }
    if (!join) join = proseOutlineMergedJoin(plan, proseOutlineMergedReportSource(plan));
    const updating = stale || (!live && options.pending === true);
    const count = join.sections;
    const parts = [];
    if (count > 0) parts.push(`${count} ${count === 1 ? "section" : "sections"}`);
    parts.push(beatsProgressText(plan));
    return {
      path: key,
      plan,
      rows: join.rows,
      live: Boolean(live),
      stale,
      updating,
      sections: count,
      summary: parts.join(" · "),
      pending: plan.align?.pending || 0,
      signature: proseOutlineMergedSignature(plan, join, [Boolean(live), stale, updating]),
    };
  } catch (_) {
    return null;
  }
}

// The Outline's first-paint rule on a merged card. Beats folds into Outline,
// so a Beats rule (`cabinets.prose.beats`, `cabinets.all.beats`) applies to
// Outline whenever Outline has no rule of its own.
function proseOutlineMergedDefaultOpen(plan, options = {}) {
  try {
    const own = propertyCardCabinetConfiguredOwnRule("prose", "outline", options);
    const beats = own ? null : propertyCardCabinetConfiguredOwnRule("prose", "beats", options);
    if (!own && beats) {
      if (beats.type === "fixed") return beats.open === true;
      if (beats.type === "upTo") return Number.isInteger(plan?.active) && plan.active >= 1 && plan.active <= beats.max;
    }
  } catch (_) {}
  return propertyCardCabinetDefaultOpen("outline", { ...options, species: "prose" });
}

function proseOutlineMergedResetForTests() {
  proseOutlineMergedSources.clear();
  return true;
}
