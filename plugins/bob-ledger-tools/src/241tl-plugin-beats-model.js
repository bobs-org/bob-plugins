// Beat plan model for a prose album: the read-only `albums[].prose` object
// bob publishes (`prose_albums_v1`), indexed by the note the album feeds.
// bob owns order, nesting, validity, and counts. This layer checks the shape
// and prepares text; it never recomputes the plan. Anything malformed decodes
// to null, so a surface shows no plan rather than a partial one.
const BEATS_CAPABILITY = "prose_albums_v1";
const BEATS_UNSECTIONED = "\u0000unsectioned";

// Bob's fixed beat statuses and roles, with the glyphs its docs use.
const BEATS_STATUS = Object.freeze({
  seed: Object.freeze({ icon: "🌱", noun: "seed", label: "Seed" }),
  to_write: Object.freeze({ icon: "✍️", noun: "to write", label: "To write" }),
  placed: Object.freeze({ icon: "📌", noun: "placed", label: "Placed" }),
  later: Object.freeze({ icon: "⏭️", noun: "later", label: "Later" }),
  cut: Object.freeze({ icon: "✂️", noun: "cut", label: "Cut" }),
});
const BEATS_PARKED = Object.freeze(["seed", "later", "cut", "other"]);

const beatsModels = new WeakMap();

function beatsObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function beatsNullableString(value) {
  return value === null || value === undefined || typeof value === "string";
}

function beatsPositive(value) {
  return Number.isInteger(value) && value > 0 ? value : null;
}

// One `unmatched_headings` row: a heading no section claims, in note order.
// Bad rows are dropped, since this list only informs; it never moves a beat.
function beatsDecodeUnmatched(raw) {
  if (!Array.isArray(raw)) return [];
  const rows = [];
  for (const row of raw) {
    if (!beatsObject(row) || !beatsPositive(row.line) || typeof row.text !== "string") continue;
    rows.push({
      line: row.line,
      text: row.text,
      words: beatsHeadingWords(row.text),
      level: beatsPositive(row.level),
      parent: typeof row.parent === "string" && row.parent ? row.parent : null,
      depth: Number.isInteger(row.depth) && row.depth >= 0 ? row.depth : null,
      action: typeof row.action === "string" ? row.action : "",
      item: typeof row.item === "string" && row.item ? row.item : null,
    });
  }
  return rows;
}

function beatsDecodeAlign(raw) {
  if (!beatsObject(raw) || !albumJsonCount(raw.pending)) return null;
  return { pending: raw.pending, orderDrift: raw.order_drift === true };
}

// Plain display text: wikilinks, links, code, and emphasis keep their words.
function beatsText(value) {
  if (typeof value !== "string") return "";
  return propertyCardCleanInlineText(value
    .replace(/!?\[([^\]\[]*)\]\([^)\s]*\)/g, "$1")
    .replace(/(`+)([^`]+)\1/g, "$2")
    .replace(/(\*{1,3})(\S(?:[^*]*\S)?)\1/g, "$2"));
}

// Heading words, step for step as bob's `heading_words`
// (src/native/prose/sections.rs). Album sections pair with headings by these
// words, so both sides must agree byte for byte; bob-cli's
// tests/fixtures/prose/heading_words.json, copied into scripts/fixtures/prose,
// pins it. Rust's `\d` is any decimal digit and its `trim` is White_Space
// (JS `trim` also eats U+FEFF and keeps U+0085), so neither JS default is used.
const BEATS_SECTION_NUMBER = /^(\p{Nd}{1,3}\.|\p{Nd}{1,3}(?:\.\p{Nd}{1,3})+\.?)(?:[ \t]+|$)/u;
const BEATS_TRAILING_BLOCK_ID = /[ \t]\^[A-Za-z0-9-]+[ \t]*$/;
const BEATS_LINK_OR_FOOTNOTE = /\[\^[^\]]*\]|\[([^\[\]]*)\]\([^)]*\)/gu;
const BEATS_WORD_CHARACTER = /^[\p{Alphabetic}\p{N}]$/u;
const BEATS_APOSTROPHES = new Set(["'", "\u2018", "\u2019", "\u02bc"]);

function beatsTrimStart(text) {
  return text.replace(/^\p{White_Space}+/u, "");
}

function beatsTrim(text) {
  return beatsTrimStart(text).replace(/\p{White_Space}+$/u, "");
}

// One leading house-style section number (`3.`, `3.2`, `3.2.`), as bob's
// `strip_section_number`: `{ token, rest }`, token null when there is none.
function beatsStripSectionNumber(text) {
  const title = String(text ?? "");
  const match = BEATS_SECTION_NUMBER.exec(title);
  if (!match) return { token: null, rest: title };
  return { token: match[1], rest: beatsTrimStart(title.slice(match[0].length)) };
}

// `[[target]]` reads as its target, `[[target|alias]]` as its alias.
function beatsReplaceWikilinks(text) {
  let out = "";
  let rest = text;
  for (let start = rest.indexOf("[["); start >= 0; start = rest.indexOf("[[")) {
    out += rest.slice(0, start);
    rest = rest.slice(start + 2);
    const end = rest.indexOf("]]");
    if (end < 0) return `${out}[[${rest}`;
    const inner = rest.slice(0, end);
    out += inner.slice(inner.lastIndexOf("|") + 1);
    rest = rest.slice(end + 2);
  }
  return out + rest;
}

// Code spans keep their text; every other `*` and `_` goes. Only ASCII is
// compared, so UTF-16 indices walk it the way bob walks chars.
function beatsStripInlineMarkup(text) {
  const plain = beatsReplaceWikilinks(text);
  let out = "";
  let index = 0;
  while (index < plain.length) {
    const character = plain[index];
    if (character === "`") {
      let ticks = 1;
      while (plain[index + ticks] === "`") ticks += 1;
      const close = plain.indexOf("`".repeat(ticks), index + ticks);
      if (close >= 0) {
        out += plain.slice(index + ticks, close);
        index = close + ticks;
        continue;
      }
    }
    if (character === "*" || character === "_") {
      index += plain[index + 1] === character ? 2 : 1;
      continue;
    }
    out += character;
    index += 1;
  }
  return out;
}

// The words of a heading or a label, and nothing else: no section number,
// inline markup, emoji, punctuation, or case. Two titles name the same
// section exactly when their words match. Empty when there are no words.
function beatsHeadingWords(value) {
  const title = beatsStripSectionNumber(beatsTrim(String(value ?? ""))).rest
    .replace(BEATS_TRAILING_BLOCK_ID, "")
    .replace(BEATS_LINK_OR_FOOTNOTE, "$1");
  const characters = Array.from(beatsStripInlineMarkup(title).normalize("NFC"));
  let words = "";
  for (let index = 0; index < characters.length; index += 1) {
    const character = characters[index];
    // A variation selector or keycap mark makes the character before it an
    // emoji, even when that character is a digit or a letter.
    const next = characters[index + 1];
    const emoji = next === "\ufe0f" || next === "\u20e3";
    // Apostrophes join a word ("what's") instead of splitting it.
    if (!emoji && BEATS_APOSTROPHES.has(character)) continue;
    // One character at a time, as Rust's `char::to_lowercase`: no final sigma.
    words += emoji || !BEATS_WORD_CHARACTER.test(character) ? " " : character.toLowerCase();
  }
  return words.split(" ").filter(Boolean).join(" ");
}

function beatsDecodeRow(raw, context = {}) {
  if (!beatsObject(raw) || typeof raw.stem !== "string" || !raw.stem
    || typeof raw.path !== "string" || !raw.path || typeof raw.title !== "string"
    || !["status", "role", "cue", "lead", "fingerprint"].every((key) => beatsNullableString(raw[key]))) {
    throw new Error("malformed beat row");
  }
  return {
    stem: raw.stem,
    path: albumReportPath(raw.path),
    title: beatsText(raw.title) || raw.stem,
    status: raw.status || null,
    role: raw.role === "anchor" || raw.role === "fold" ? raw.role : null,
    cue: beatsText(raw.cue),
    // The stored text, so editing a cue keeps its markup.
    cueSource: raw.cue || "",
    lead: beatsText(raw.lead),
    section: typeof raw.section === "string" ? raw.section : (context.section ?? null),
    host: typeof raw.host === "string" ? raw.host : (context.host ?? null),
    order: typeof raw.order === "number" && Number.isFinite(raw.order) ? raw.order : null,
    fingerprint: raw.fingerprint || "",
  };
}

function beatsDecodeRows(raw, context = {}) {
  if (!Array.isArray(raw)) throw new Error("malformed beat list");
  return raw.map((row) => beatsDecodeRow(row, context));
}

function beatsDecodeSection(raw) {
  if (!beatsObject(raw) || typeof raw.value !== "string" || typeof raw.label !== "string"
    || !albumJsonCount(raw.depth) || !albumJsonCount(raw.placed) || !albumJsonCount(raw.active)
    || !beatsObject(raw.heading) || typeof raw.heading.state !== "string"
    || !beatsNullableString(raw.heading.text)
    || !(raw.heading.line === null || raw.heading.line === undefined || albumJsonCount(raw.heading.line))
    || !Array.isArray(raw.anchors)) {
    throw new Error("malformed section");
  }
  // `level` (matched) and `insert_line` (missing) come with `prose_align_v1`;
  // an older bob leaves them out, and a bad value reads as absent.
  const heading = {
    state: raw.heading.state,
    text: raw.heading.text || "",
    line: raw.heading.line || null,
    level: beatsPositive(raw.heading.level),
    insertLine: beatsPositive(raw.heading.insert_line),
  };
  const beats = [];
  for (const anchor of raw.anchors) {
    const folds = beatsDecodeRows(anchor.folds, { section: raw.value, host: anchor.stem })
      .map((fold) => ({ ...fold, nested: true }));
    beats.push({ ...beatsDecodeRow(anchor, { section: raw.value }), nested: false, carries: folds });
    beats.push(...folds);
  }
  for (const loose of beatsDecodeRows(raw.loose, { section: raw.value })) beats.push({ ...loose, nested: false, carries: [] });
  return {
    value: raw.value,
    // A section reads as it does in the post, number included.
    name: beatsText(heading.text) || beatsText(raw.label) || raw.value,
    depth: raw.depth,
    heading,
    placed: raw.placed,
    active: raw.active,
    finished: raw.active > 0 && raw.placed >= raw.active,
    beats,
  };
}

function beatsDecodeNotice(raw) {
  if (!beatsObject(raw) || typeof raw.stem !== "string" || typeof raw.message !== "string"
    || !beatsNullableString(raw.fix)) throw new Error("malformed notice");
  return { stem: raw.stem, message: beatsText(raw.message), fix: beatsText(raw.fix) };
}

// FNV-1a over the plan's JSON plus its length: enough to tell one plan from
// the next without carrying the whole object inside card signatures.
function beatsDigest(text) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 0x01000193);
  }
  return `${text.length.toString(36)}-${(hash >>> 0).toString(36)}`;
}

// One ready album's plan, or null for an unbound, held, or malformed one.
function beatsDecodePlan(album) {
  try {
    const raw = album?.prose;
    if (!beatsObject(raw) || raw.state !== "ready" || typeof raw.note !== "string" || !raw.note
      || !beatsObject(raw.counts) || !albumJsonCount(raw.counts.placed) || !albumJsonCount(raw.counts.active)
      || !Array.isArray(raw.sections) || !beatsObject(raw.parked) || !Array.isArray(raw.attention)) return null;
    const sections = raw.sections.map(beatsDecodeSection);
    const unsectioned = beatsDecodeRows(raw.unsectioned).map((beat) => ({ ...beat, nested: false, carries: [] }));
    const parked = {};
    for (const key of BEATS_PARKED) parked[key] = beatsDecodeRows(raw.parked[key]);
    const byStem = new Map();
    for (const beat of [
      ...sections.flatMap((section) => section.beats), ...unsectioned,
      ...BEATS_PARKED.flatMap((key) => parked[key]),
    ]) byStem.set(beat.stem, beat);
    const title = beatsText(album.title) || album.stem;
    return Object.freeze({
      note: albumReportPath(raw.note),
      noteTitle: beatsText(raw.note_title),
      sectionField: typeof raw.section_field === "string" && raw.section_field ? raw.section_field : "section",
      album: Object.freeze({ stem: album.stem, path: albumReportPath(album.path), title }),
      placed: raw.counts.placed,
      active: raw.counts.active,
      sections,
      unsectioned,
      parked,
      attention: raw.attention.map(beatsDecodeNotice),
      // `prose_align_v1` additions: empty and null from an older bob.
      unmatched: beatsDecodeUnmatched(raw.unmatched_headings),
      align: beatsDecodeAlign(raw.align),
      byStem,
      digest: beatsDigest(JSON.stringify([title, raw])),
    });
  } catch (_) {
    return null;
  }
}

// Bound albums by the path of the note they feed. Built once per report, so
// painting any other prose note costs one lookup in a (usually empty) map.
function beatsNoteIndex(report) {
  const index = new Map();
  if (!Array.isArray(report?.capabilities) || !report.capabilities.includes(BEATS_CAPABILITY)) return index;
  for (const album of Array.isArray(report.albums) ? report.albums : []) {
    const prose = album?.prose;
    if (beatsObject(prose) && prose.state === "ready" && typeof prose.note === "string" && prose.note) {
      index.set(albumReportPath(prose.note), album);
    }
  }
  return index;
}

function beatsPlanForAlbum(album) {
  if (!beatsObject(album)) return null;
  if (!beatsModels.has(album)) beatsModels.set(album, beatsDecodePlan(album));
  return beatsModels.get(album);
}

function beatsPlanForNote(plugin, path) {
  const album = plugin?.albumReport?.albumsByProseNote?.get(path);
  return album ? beatsPlanForAlbum(album) : null;
}

function beatsProgressText(plan) {
  return plan.active > 0 ? `${plan.placed} of ${plan.active} placed` : "No beats in this draft yet";
}

function beatsPillModel(plan) {
  if (!plan) return null;
  return {
    text: plan.active > 0 ? `📇 ${plan.placed}/${plan.active} placed` : "📇 No beats yet",
    title: `Beats from ${plan.album.title} · ${beatsProgressText(plan)}`,
  };
}

function beatsAttentionChip(plan) {
  const count = plan.attention.length;
  if (!count) return null;
  return {
    icon: "⚠", word: "to fix", count,
    title: count === 1 ? "1 beat problem; open Beats for the fix" : `${count} beat problems; open Beats for the fixes`,
  };
}

// `[{ key, icon, count, noun, titles }]`, without the empty groups.
function beatsParkedGroups(plan) {
  return BEATS_PARKED.filter((key) => plan.parked[key].length > 0).map((key) => {
    const rows = plan.parked[key];
    const noun = BEATS_STATUS[key]?.noun || "other";
    return {
      key,
      icon: BEATS_STATUS[key]?.icon || "•",
      count: rows.length,
      noun: key === "seed" && rows.length !== 1 ? "seeds" : noun,
      titles: rows.map((row) => row.title),
    };
  });
}

function beatsParkedValue(key) {
  return `\u0000parked:${key}`;
}

// Parked groups as sections so the Beats sheet can land on a seed, later, or
// cut row. The cabinet keeps the one-line summary.
function beatsParkedSheetSections(plan) {
  return beatsParkedGroups(plan).map((group) => ({
    value: beatsParkedValue(group.key),
    name: `${group.icon} ${group.noun.charAt(0).toLocaleUpperCase()}${group.noun.slice(1)}`,
    depth: 0,
    heading: null,
    finished: false,
    placed: 0,
    active: 0,
    parked: true,
    beats: (plan.parked[group.key] || []).map((beat) => ({ ...beat, nested: false, carries: [] })),
  }));
}

function beatsUnsectionedSection(plan) {
  return {
    value: BEATS_UNSECTIONED,
    name: "No section",
    depth: 0,
    heading: null,
    finished: false,
    placed: 0,
    active: 0,
    beats: plan.unsectioned,
  };
}

function beatsPlanSections(plan, options = {}) {
  const sections = [...plan.sections];
  if (plan.unsectioned.length) sections.push(beatsUnsectionedSection(plan));
  if (options.parked === true) sections.push(...beatsParkedSheetSections(plan));
  return sections;
}

function beatsMatchQuery(beat, query) {
  const text = String(query || "").trim().toLocaleLowerCase();
  if (!text) return true;
  return [beat.title, beat.cue, beat.lead, beat.stem]
    .some((value) => String(value || "").toLocaleLowerCase().includes(text));
}

// Every heading in a live buffer: `{ line, level, words }`, 0-based lines.
// Frontmatter and fenced code are skipped.
function beatsBufferHeadings(lines) {
  const headings = [];
  let index = 0;
  if (/^---\s*$/.test(lines[0] || "")) {
    const end = lines.findIndex((line, at) => at > 0 && /^(?:---|\.\.\.)\s*$/.test(line));
    if (end > 0) index = end + 1;
  }
  let fence = null;
  for (; index < lines.length; index += 1) {
    const line = lines[index];
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null;
      continue;
    }
    if (mark) {
      fence = mark[1];
      continue;
    }
    const atx = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (atx) {
      headings.push({ line: index, level: atx[1].length, words: beatsHeadingWords(atx[2]) });
      continue;
    }
    const setext = /^ {0,3}(=+|-{2,})[ \t]*$/.exec(lines[index + 1] || "");
    if (setext && line.trim() && !/^ {0,3}(?:[>|]|[-*+] |\d+[.)] )|^\t| {4}/.test(line)) {
      headings.push({ line: index, level: setext[1][0] === "=" ? 1 : 2, words: beatsHeadingWords(line) });
      index += 1;
    }
  }
  return headings;
}

// Where a section's heading is in the live buffer (0-based), or null. bob's
// saved line wins while it still reads the same; after an unsaved edit the
// nearest heading with the same words does.
function beatsSectionLine(section, headings, lineCount) {
  const { state, text, line } = section.heading;
  if (state === "preamble") return line && line <= lineCount ? line - 1 : null;
  if (state !== "matched" || !line) return null;
  const words = beatsHeadingWords(text);
  let best = null;
  for (const heading of headings) {
    if (heading.words !== words) continue;
    if (best === null || Math.abs(heading.line - (line - 1)) < Math.abs(best - (line - 1))) best = heading.line;
  }
  return best;
}

// The section a caret line is in: the nearest heading above it, else that
// heading's closest listed parent. Before every heading it is the opening.
function beatsCaretSection(plan, text, caretLine) {
  if (!plan || typeof text !== "string" || !Number.isInteger(caretLine) || caretLine < 0) return null;
  const lines = text.split(/\r?\n/);
  const headings = beatsBufferHeadings(lines);
  const owners = new Map();
  for (const section of plan.sections) {
    if (section.heading.state !== "matched") continue;
    const line = beatsSectionLine(section, headings, lines.length);
    if (line !== null && !owners.has(line)) owners.set(line, section.value);
  }
  const above = headings.filter((heading) => heading.line <= caretLine);
  let level = Infinity;
  for (const heading of above.slice().reverse()) {
    if (heading.level >= level) continue;
    if (owners.has(heading.line)) return owners.get(heading.line);
    level = heading.level;
  }
  // A lone H1 is the post's title, so the text under it is still the opening.
  if (above.some((heading) => heading.level > 1)) return null;
  return plan.sections.find((section) => section.heading.state === "preamble")?.value ?? null;
}
