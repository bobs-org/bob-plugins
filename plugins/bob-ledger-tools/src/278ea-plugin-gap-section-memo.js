// Memoized `## Gaps` classification for the Live Preview row painter
// (`278e`) and its ghost-row StateField. Both rebuild on every daily-note
// transaction, and the painter also rebuilds on viewport movement and at
// painted-row caret boundaries, so the whole-note parse, the day-ribbon
// build, and the paint model are cached instead of recomputed per call:
//
// - Parse: keyed by CodeMirror document identity. A transaction carries the
//   previous parse to its new document only when every changed line, before
//   and after the change, is neither structural (a heading, fence marker, or
//   `---` rule, which can open, close, hide, or end a section) nor inside a
//   Gaps section through its terminating line, and no change at or before
//   the last section adds or removes lines. Rows are offset-free
//   projections, so a carried parse equals a fresh parse of the new text.
// - Ribbon: keyed by the Day Strip stats cache entry (report identity and
//   fetch time) plus the request key, note day, and local today. Cached
//   reports are replaced, never mutated.
// - Model and paint: the same parse and ribbon inputs return the same model
//   object; the paint model is cached per model and clock minute.
//
// Each cache holds a pure function of its key, read at paint time; nothing
// is persisted, and a changed input always misses. Never throws.

const gapSectionParseByDoc = new WeakMap();
const gapSectionModelByParse = new WeakMap();
const gapSectionPaintByModel = new WeakMap();
const gapSectionMemoCounters = {
  parses: 0,
  carried: 0,
  docHits: 0,
  ribbonBuilds: 0,
  modelBuilds: 0,
  paintBuilds: 0,
};
const GAP_SECTION_NO_PARSE = Object.freeze({
  rows: null,
  headerNumber: null,
  regions: Object.freeze([]),
  lastLine: -1,
});
const GAP_SECTION_NO_RIBBON = Object.freeze({ ribbon: null, decoded: null });
const GAP_SECTION_RIBBON_MEMO_SIZE = 8;

function gapSectionMemoCountersSnapshot() {
  return { ...gapSectionMemoCounters };
}

function gapSectionMemoCountersReset() {
  for (const key of Object.keys(gapSectionMemoCounters)) gapSectionMemoCounters[key] = 0;
}

// The paint model reads pins, kinds, line numbers, and row diagnostics; it
// never reads source offsets, so the cached row drops them.
function gapSectionPaintRow(row) {
  return Object.freeze({
    line: row.line,
    lineIndex: row.lineIndex,
    kind: row.kind,
    minutes: row.minutes,
    hhmm: row.hhmm,
    text: row.text,
    children: row.children,
    childrenEnd: row.childrenEnd,
    malformedReason: row.malformedReason,
    duplicatePin: row.duplicatePin,
    tooLong: row.tooLong,
  });
}

// Parse one normalized note text into the painter's section input: every
// Gaps section's rows, the first header line number, and each section's
// 0-based line region from its header through its terminating line.
function gapSectionParseText(text) {
  try {
    gapSectionMemoCounters.parses += 1;
    const content = typeof text === "string" ? text : "";
    if (!content) return GAP_SECTION_NO_PARSE;
    let sections = null;
    try {
      sections = typeof gapNotesParseAllSections === "function" ? gapNotesParseAllSections(content) : null;
    } catch (error) {
      sections = null;
    }
    if (!Array.isArray(sections) || sections.length === 0 || !sections[0]) return GAP_SECTION_NO_PARSE;
    const rows = [];
    const regions = [];
    let lastLine = -1;
    for (const section of sections) {
      if (!section) continue;
      const start = Number.isInteger(section.headerLine) ? section.headerLine : 0;
      const end = Number.isInteger(section.contentEnd) ? section.contentEnd : Number.MAX_SAFE_INTEGER;
      regions.push(Object.freeze([start, end]));
      lastLine = Math.max(lastLine, end);
      for (const row of Array.isArray(section.rows) ? section.rows : []) {
        if (row) rows.push(gapSectionPaintRow(row));
      }
    }
    const first = sections[0];
    return Object.freeze({
      rows: Object.freeze(rows),
      headerNumber: Number.isInteger(first.headerNumber) ? first.headerNumber : null,
      regions: Object.freeze(regions),
      lastLine,
    });
  } catch (error) {
    return GAP_SECTION_NO_PARSE;
  }
}

// A line that can change section boundaries anywhere in the note: any
// heading, any fence marker, or a frontmatter rule. Deliberately broader
// than the parser's own rules.
function gapSectionStructuralLine(text) {
  const value = typeof text === "string" ? text : "";
  if (value.trim() === "---") return true;
  const lead = value.trimStart();
  return lead.startsWith("#") || lead.startsWith("```") || lead.startsWith("~~~");
}

// True when `changes` (startDoc -> doc) cannot change the parse of
// `previous`: see the fragment header. Unknown shapes never carry.
function gapSectionParseCarries(previous, startDoc, doc, changes) {
  try {
    if (!previous || !Array.isArray(previous.regions)) return false;
    if (!changes || typeof changes.iterChangedRanges !== "function") return false;
    for (const target of [startDoc, doc]) {
      if (!target || typeof target.lineAt !== "function" || typeof target.line !== "function") return false;
    }
    if (Number.isFinite(changes.length) && Number.isFinite(startDoc.length) && changes.length !== startDoc.length) return false;
    if (Number.isFinite(changes.newLength) && Number.isFinite(doc.length) && changes.newLength !== doc.length) return false;
    let carries = true;
    changes.iterChangedRanges((fromA, toA, fromB, toB) => {
      if (!carries) return;
      const oldFirst = startDoc.lineAt(fromA).number;
      const oldLast = startDoc.lineAt(toA).number;
      const newFirst = doc.lineAt(fromB).number;
      const newLast = doc.lineAt(toB).number;
      // Regions are 0-based line indexes; CodeMirror numbers are 1-based.
      if (oldFirst - 1 <= previous.lastLine && newLast - newFirst !== oldLast - oldFirst) {
        carries = false;
        return;
      }
      for (const [start, end] of previous.regions) {
        if (oldFirst - 1 <= end && oldLast - 1 >= start) {
          carries = false;
          return;
        }
      }
      for (let number = oldFirst; carries && number <= oldLast; number += 1) {
        if (gapSectionStructuralLine(startDoc.line(number).text)) carries = false;
      }
      for (let number = newFirst; carries && number <= newLast; number += 1) {
        if (gapSectionStructuralLine(doc.line(number).text)) carries = false;
      }
    });
    return carries;
  } catch (error) {
    return false;
  }
}

function gapSectionDocText(doc) {
  let text = "";
  try {
    const facts = typeof editorDocumentFacts === "function" ? editorDocumentFacts(doc) : null;
    text = facts ? facts.text() : String(doc.toString());
  } catch (error) {
    try {
      text = String(doc.toString());
    } catch (inner) {
      text = "";
    }
  }
  return text.indexOf("\r") === -1 ? text : text.replace(/\r\n/g, "\n");
}

// The section input for one document. `prior` is `{ startDoc, changes }`
// from the transaction or view update that produced `doc`, when known.
function gapSectionParseForDoc(doc, prior) {
  try {
    if (!doc || typeof doc !== "object" || typeof doc.toString !== "function") return null;
    const cached = gapSectionParseByDoc.get(doc);
    if (cached) {
      gapSectionMemoCounters.docHits += 1;
      return cached;
    }
    const startDoc = prior && typeof prior === "object" ? prior.startDoc : null;
    const previous = startDoc && startDoc !== doc && typeof startDoc === "object"
      ? gapSectionParseByDoc.get(startDoc)
      : null;
    if (previous && gapSectionParseCarries(previous, startDoc, doc, prior.changes)) {
      gapSectionParseByDoc.set(doc, previous);
      gapSectionMemoCounters.carried += 1;
      return previous;
    }
    const entry = gapSectionParseText(gapSectionDocText(doc));
    gapSectionParseByDoc.set(doc, entry);
    return entry;
  } catch (error) {
    return null;
  }
}

// One classification model per parse and ribbon inputs. The model is a
// pure function of these fields, so equal inputs share one frozen object.
function gapSectionModelFor(parse, inputs) {
  try {
    if (!parse || !Array.isArray(parse.rows)) return null;
    const safe = inputs && typeof inputs === "object" ? inputs : {};
    const fields = {
      noteDate: typeof safe.noteDate === "string" ? safe.noteDate : "",
      today: typeof safe.today === "string" ? safe.today : "",
      ribbon: safe.ribbon || null,
      decoded: safe.decoded || null,
      requestKey: safe.requestKey || null,
      fetchedAt: safe.fetchedAt === undefined ? null : safe.fetchedAt,
    };
    const previous = gapSectionModelByParse.get(parse);
    if (
      previous &&
      previous.noteDate === fields.noteDate &&
      previous.today === fields.today &&
      previous.ribbon === fields.ribbon &&
      previous.decoded === fields.decoded &&
      previous.requestKey === fields.requestKey &&
      previous.fetchedAt === fields.fetchedAt
    ) {
      return previous;
    }
    gapSectionMemoCounters.modelBuilds += 1;
    const model = Object.freeze({
      headerNumber: parse.headerNumber,
      rows: parse.rows,
      ...fields,
    });
    gapSectionModelByParse.set(parse, model);
    return model;
  } catch (error) {
    return null;
  }
}

function gapSectionPaintModelFor(model, nowMinute) {
  try {
    if (!model || typeof model !== "object") return gapSectionPaintModel({});
    const cached = gapSectionPaintByModel.get(model);
    if (cached && cached.nowMinute === nowMinute) return cached.paint;
    gapSectionMemoCounters.paintBuilds += 1;
    const paint = gapSectionPaintModel({
      rows: model.rows,
      ribbon: model.ribbon,
      decoded: model.decoded,
      nowMinute,
      fetchedAt: model.fetchedAt,
    });
    gapSectionPaintByModel.set(model, { nowMinute, paint });
    return paint;
  } catch (error) {
    return gapSectionPaintModel({});
  }
}

// Day ribbon and decoded Gap Notes for one cached stats entry. The plugin
// owns the small per-day map so a refreshed entry rebuilds exactly once.
function gapSectionRibbonFor(plugin, noteDate, today, cached) {
  try {
    if (!cached || !cached.report) return GAP_SECTION_NO_RIBBON;
    if (!(plugin.gapSectionRibbonMemo instanceof Map)) plugin.gapSectionRibbonMemo = new Map();
    const memo = plugin.gapSectionRibbonMemo;
    const key = [noteDate, today, cached.key || ""].join("|");
    const previous = memo.get(key);
    if (previous && previous.report === cached.report && previous.fetchedAt === cached.fetchedAt) return previous;
    gapSectionMemoCounters.ribbonBuilds += 1;
    let ribbon = null;
    let decoded = null;
    try {
      ribbon = typeof dayRibbonBuild === "function"
        ? dayRibbonBuild(cached.report, noteDate, { localToday: today, fetchedAt: cached.fetchedAt })
        : null;
    } catch (error) {
      ribbon = null;
    }
    if (!ribbon || ribbon.present !== true) ribbon = null;
    try {
      decoded = ribbon && ribbon.daySpan ? gapSectionDecodeNotes(ribbon.daySpan) : null;
    } catch (error) {
      decoded = null;
    }
    const entry = Object.freeze({ report: cached.report, fetchedAt: cached.fetchedAt, ribbon, decoded });
    memo.delete(key);
    memo.set(key, entry);
    while (memo.size > GAP_SECTION_RIBBON_MEMO_SIZE) memo.delete(memo.keys().next().value);
    return entry;
  } catch (error) {
    return GAP_SECTION_NO_RIBBON;
  }
}
