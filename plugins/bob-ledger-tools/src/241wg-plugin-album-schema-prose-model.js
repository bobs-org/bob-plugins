// Prose binding model for the album card and its editor: the note an album
// feeds, the field that holds the note's sections, and the hand-set headings.
// bob decides whether a binding is ready, plans the beats, and owns every
// write. This layer reads the report, plus the authored `prose:` block for the
// two things the report leaves out: the stored link and the exceptions.

// The fixed names bob adds on a bind and locks while the album is bound.
const SCHEMA_PROSE_LOCKED = Object.freeze({
  status: Object.freeze(Object.keys(BEATS_STATUS)),
  role: Object.freeze(["anchor", "fold"]),
  host: Object.freeze([]),
  placement: Object.freeze([]),
  order: Object.freeze([]),
});
const SCHEMA_PROSE_SECTION_FIELD = "section";
const SCHEMA_PROSE_OPENING = "preamble";

function schemaProseCapable(model) {
  return model?.proseCapable === true;
}

function schemaProseCache(app, path) {
  try {
    const file = app?.vault?.getAbstractFileByPath?.(path);
    return (file && app?.metadataCache?.getFileCache?.(file)) || null;
  } catch (_) {
    return null;
  }
}

// `{ link, exceptions: [{ value, heading }] }` as the album's YAML holds them.
function schemaProseAuthored(frontmatter) {
  const block = beatsObject(frontmatter?.prose) ? frontmatter.prose : {};
  const sections = beatsObject(block.sections) ? block.sections : {};
  return {
    link: typeof block.note === "string" ? block.note.trim() : "",
    exceptions: Object.entries(sections)
      .filter(([, heading]) => ["string", "number", "boolean"].includes(typeof heading))
      .map(([value, heading]) => ({ value, heading: String(heading).trim() })),
  };
}

// The album's binding, or null when it has none. `ready` is bob's word; a held
// binding changes nothing else on the album.
function schemaProseModel(entry, options = {}) {
  try {
    const raw = entry?.prose;
    if (!beatsObject(raw)) return null;
    const cached = schemaProseCache(options, albumReportPath(entry.path));
    const authored = schemaProseAuthored(cached?.frontmatter);
    const note = typeof raw.note === "string" ? albumReportPath(raw.note) : "";
    const ready = raw.state === "ready" && Boolean(note);
    const codes = (Array.isArray(entry.issues) ? entry.issues : []).map((issue) => String(issue?.code || ""));
    const title = beatsText(raw.note_title)
      || (note && proseNoteCardTitleParts(schemaProseCache(options, note)?.frontmatter, note).text)
      || authored.link.replace(/^\[\[|\]\]$/g, "");
    return {
      ready,
      note,
      title: title || "an unknown note",
      link: authored.link,
      sectionField: String(raw.section_field || SCHEMA_PROSE_SECTION_FIELD),
      exceptions: authored.exceptions,
      // A bound schema that lost a beat field or choice; binding again adds it.
      incomplete: codes.includes("album_prose_contract_incomplete"),
      placed: ready && albumJsonCount(raw.counts?.placed) ? raw.counts.placed : null,
      active: ready && albumJsonCount(raw.counts?.active) ? raw.counts.active : null,
      // Align items that write by default, when bob can align (`prose_align_v1`).
      alignPending: ready && Array.isArray(options.capabilities) && options.capabilities.includes("prose_align_v1")
        ? (albumJsonCount(raw.align?.pending) ? raw.align.pending : 0) : null,
      sections: ready && Array.isArray(raw.sections)
        ? raw.sections.filter(beatsObject).map((section) => ({
          value: String(section.value ?? ""),
          heading: section.heading?.state === "matched" ? String(section.heading.text || "") : "",
        }))
        : [],
    };
  } catch (_) {
    return null;
  }
}

// Fields bob accepts as the section field.
function schemaProseSectionFields(model) {
  return (model?.fields || []).filter((field) => field.kind === "choices" && field.list !== true
    && field.key !== "status" && field.key !== "role");
}

// The bound note's title when removing this field or choice would refuse,
// else "". A held binding locks nothing.
function schemaProseLock(model, fieldKey, value = null) {
  const prose = model?.prose;
  if (!prose?.ready) return "";
  const choices = Object.prototype.hasOwnProperty.call(SCHEMA_PROSE_LOCKED, fieldKey)
    ? SCHEMA_PROSE_LOCKED[fieldKey] : null;
  const locked = value === null
    ? choices !== null || fieldKey === prose.sectionField
    : choices !== null && choices.includes(value);
  return locked ? prose.title : "";
}

function schemaProseTargetLock(model, target) {
  if (target?.kind === "field") return schemaProseLock(model, target.field.key);
  if (target?.kind === "choice") return schemaProseLock(model, target.field.key, target.choice.value);
  return "";
}

function schemaProseLockText(title, noun) {
  return `Locked by “${title}”: its beats need this ${noun}, so it can't be removed. The label and description stay editable.`;
}

// `sections from Section · 1 heading set by hand`
function schemaProseDetailText(model) {
  const prose = model?.prose;
  if (!prose) return "";
  const parts = [`sections from ${albumHeaderFieldLabel(model.fields, prose.sectionField)}`];
  const count = prose.exceptions.length;
  if (count) parts.push(`${count} ${count === 1 ? "heading" : "headings"} set by hand`);
  return parts.join(" · ");
}

function schemaProseProgressText(model) {
  const prose = model?.prose;
  if (!prose?.ready || prose.placed === null || prose.active === null) return "";
  return prose.active > 0 ? `${prose.placed} of ${prose.active} placed` : "no beats yet";
}

// Every prose note an album could feed, by title. `owner` names the album
// that already feeds it, because a note has one album.
function schemaProseNotes(app, report, model) {
  const notes = [];
  for (const file of app?.vault?.getMarkdownFiles?.() || []) {
    const path = albumReportPath(file?.path);
    if (!path || path.split("/").some((part) => part === "_templates" || part === "_conflicts")) continue;
    const frontmatter = schemaProseCache(app, path)?.frontmatter;
    if (!noteCardIsProseKind(frontmatter)) continue;
    const owner = report?.albumsByProseNote?.get?.(path);
    notes.push({
      path,
      title: proseNoteCardTitleParts(frontmatter, path).text || path,
      owner: owner && albumReportPath(owner.path) !== model.path ? beatsText(owner.title) || owner.stem : "",
    });
  }
  const current = model.prose?.note;
  if (current && !notes.some((note) => note.path === current)) {
    notes.push({ path: current, title: model.prose.title, owner: "" });
  }
  return notes.sort((left, right) => left.title.localeCompare(right.title) || left.path.localeCompare(right.path));
}

// The link to store: the bare stem while it names one note, else the path.
function schemaProseLink(app, path) {
  const stem = proseNoteCardStem(path);
  const twins = (app?.vault?.getMarkdownFiles?.() || [])
    .filter((file) => proseNoteCardStem(file?.path).toLocaleLowerCase() === stem.toLocaleLowerCase());
  return `[[${twins.length > 1 ? path.replace(/\.md$/i, "") : stem}]]`;
}

// The note's headings as `{ text, words, level }`, or null before Obsidian has
// indexed it. bob uses the first of several headings that read the same.
function schemaProseHeadings(app, path) {
  const cache = schemaProseCache(app, path);
  if (!cache) return null;
  const seen = new Set();
  const headings = [];
  for (const raw of Array.isArray(cache.headings) ? cache.headings : []) {
    const text = String(raw?.heading || "").trim();
    const words = beatsHeadingWords(text);
    if (!words || seen.has(words)) continue;
    seen.add(words);
    headings.push({ text, words, level: Number.isInteger(raw.level) ? raw.level : 1 });
  }
  return headings;
}

// What to store for a picked heading: its own words, without the section
// number, because numbers move and bob compares words. bob strips one number,
// so a title that would lose a second one, or every word, stays whole.
function schemaProseHeadingValue(text) {
  const { token, rest } = beatsStripSectionNumber(text);
  const value = !token || beatsStripSectionNumber(rest).token || !beatsHeadingWords(rest) ? text : rest;
  return value === SCHEMA_PROSE_OPENING ? "Preamble" : value;
}

// The section field's choices in outline order, each with the heading it
// matches by name (`""` when none does).
function schemaProseSections(model, fieldKey, note, headings) {
  const field = (model?.fields || []).find((item) => item.key === fieldKey);
  if (!field) return [];
  const prose = model.prose;
  const reported = prose?.ready && prose.note === note && prose.sectionField === fieldKey
    ? new Map(prose.sections.map((section) => [section.value, section.heading])) : null;
  const byHand = new Set((prose?.exceptions || []).map((item) => item.value));
  return albumHeaderPresentField(field, model).choices.map((choice) => {
    const words = beatsHeadingWords(choice.label);
    const match = words ? (headings || []).find((heading) => heading.words === words) : null;
    return {
      value: choice.value,
      label: choice.label,
      depth: Number.isInteger(choice.depth) ? choice.depth : 0,
      heading: reported?.has(choice.value) && !byHand.has(choice.value)
        ? reported.get(choice.value) : match?.text || "",
    };
  });
}

// The `prose.set` op for one edited draft, or null when nothing would change.
// `headings` maps a section to its hand-set heading, as it will be stored.
function schemaProseOp(model, draft, link) {
  const prose = model?.prose || null;
  if (draft.unbind) return prose ? { op: "prose.set", note: null } : null;
  if (!draft.note || !draft.sectionField) return null;
  const sameNote = prose?.note === draft.note;
  const op = { op: "prose.set", note: sameNote && prose.link ? prose.link : link };
  const wanted = {};
  for (const [value, heading] of draft.headings) if (heading) wanted[value] = heading;
  const picked = Object.keys(wanted).length > 0;
  if (prose && !prose.ready) {
    // A held block may hold anything, so say everything.
    op.section_field = draft.sectionField;
    op.sections = picked ? wanted : null;
    return op;
  }
  const currentField = prose ? prose.sectionField : SCHEMA_PROSE_SECTION_FIELD;
  const sameField = draft.sectionField === currentField;
  if (!sameField) op.section_field = draft.sectionField;
  // bob drops the exceptions itself when the section field changes.
  const known = new Set(draft.headings.keys());
  const current = prose && sameField
    ? prose.exceptions.filter((item) => known.has(item.value)) : [];
  const sameHeadings = current.length === Object.keys(wanted).length
    && current.every((item) => wanted[item.value] === item.heading);
  if (!sameHeadings) op.sections = picked ? wanted : null;
  if (sameNote && sameField && sameHeadings && !prose.incomplete) return null;
  return op;
}

// What a bind would add, in plain words: `["New fields: Role, Host", …]`.
function schemaProseScaffoldLines(report, model) {
  const rows = (Array.isArray(report?.per_op) ? report.per_op : [])
    .filter((entry) => entry?.op === "prose.set" && Array.isArray(entry.scaffolded))
    .flatMap((entry) => entry.scaffolded).filter(beatsObject);
  const name = (row) => String(row.label || row.choice || row.field || "");
  const fields = rows.filter((row) => !row.choice).map(name);
  const lines = fields.length ? [`${fields.length === 1 ? "New field" : "New fields"}: ${fields.join(", ")}`] : [];
  const choices = new Map();
  for (const row of rows) {
    if (row.choice) choices.set(row.field, [...(choices.get(row.field) || []), name(row)]);
  }
  for (const [field, labels] of choices) {
    lines.push(`New in ${albumHeaderFieldLabel(model?.fields, field)}: ${labels.join(", ")}`);
  }
  return lines;
}

// bob's consequence without the raw key list that the lines above replace.
function schemaProseConsequence(report) {
  let text = String(report?.consequence || "");
  for (const entry of Array.isArray(report?.per_op) ? report.per_op : []) {
    if (entry?.op !== "prose.set" || !Array.isArray(entry.scaffolded) || !entry.scaffolded.length) continue;
    const keys = entry.scaffolded.map((row) => (row?.choice ? `${row.field}.${row.choice}` : row?.field)).join(", ");
    text = text.replace(` · adds ${keys}`, "");
  }
  return text;
}
