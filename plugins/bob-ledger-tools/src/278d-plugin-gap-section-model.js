// Gap section paint model: pure display helpers for the daily `## Gaps`
// section (gap-notes phase `obsidian_section`). Readers never repair and
// writers never reorder: the parser twin owns the rows, bob's `day_span`
// owns the geometry, and this model only presents. Covered pins are kept
// and never moved; ghost rows are decoration only and never write.
// Contract: bob-cli `docs/gap-notes.md`. This file never touches Obsidian
// state and never throws: bad input yields neutral paint.

// Minutes into `35m` / `2h 00m`, mirroring bob's `format_minutes` in
// `src/native/stats/series.rs`. Never throws.
function gapSectionFormatMinutes(value) {
  try {
    const raw = Number(value);
    if (!Number.isFinite(raw) || raw < 0) {
      return "0m";
    }
    const whole = Math.floor(raw);
    if (whole < 60) {
      return whole + "m";
    }
    const hours = Math.floor(whole / 60);
    const rest = whole % 60;
    return hours + "h " + String(rest).padStart(2, "0") + "m";
  } catch (error) {
    return "0m";
  }
}

// A pin (`0845`, `8:45`, minutes) into quiet `HH:MM` clock text, or null.
// Never throws.
function gapSectionColonPin(pin) {
  try {
    if (typeof gapNotesParsePin === "function") {
      const minutes = gapNotesParsePin(pin);
      if (
        minutes !== null &&
        Number.isInteger(minutes) &&
        minutes >= 0 &&
        minutes < 1440
      ) {
        const hhmm = gapNotesFormatHhmm(minutes);
        return hhmm.slice(0, 2) + ":" + hhmm.slice(2, 4);
      }
    }
    const raw = String(pin == null ? "" : pin).trim();
    const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
    if (match) {
      const hours = Number(match[1]);
      const minutes = Number(match[2]);
      if (hours <= 23 && minutes <= 59) {
        return String(hours).padStart(2, "0") + ":" + match[2];
      }
    }
    return null;
  } catch (error) {
    return null;
  }
}

// A pin into compact `HHMM` for card opens, or null. Never throws.
function gapSectionCompactPin(pin) {
  try {
    if (typeof gapNotesParsePin === "function") {
      const minutes = gapNotesParsePin(pin);
      if (
        minutes !== null &&
        Number.isInteger(minutes) &&
        minutes >= 0 &&
        minutes < 1440
      ) {
        return gapNotesFormatHhmm(minutes);
      }
    }
    const raw = String(pin == null ? "" : pin).trim();
    if (/^([01]\d|2[0-3])[0-5]\d$/.test(raw)) {
      return raw;
    }
    const match = /^(\d{1,2}):(\d{2})$/.exec(raw);
    if (match) {
      const hours = Number(match[1]);
      const minutes = Number(match[2]);
      if (hours <= 23 && minutes <= 59) {
        return String(hours).padStart(2, "0") + match[2];
      }
    }
    return null;
  } catch (error) {
    return null;
  }
}

// Decode bob's raw `day_span.gap_notes` block into authored, empty, covered,
// and outside rows plus the offer threshold. Older bob sends no block and
// degrades to null: structural paint only. Never throws.
function gapSectionDecodeNotes(block) {
  try {
    const source =
      block && typeof block === "object" &&
      block.gap_notes && typeof block.gap_notes === "object"
        ? block.gap_notes
        : null;
    if (!source) {
      return null;
    }
    const asCount = (value) =>
      typeof value === "number" && Number.isFinite(value)
        ? Math.max(0, Math.floor(value))
        : 0;
    const threshold =
      typeof source.threshold_minutes === "number" &&
      Number.isFinite(source.threshold_minutes)
        ? Math.max(0, Math.floor(source.threshold_minutes))
        : null;
    const empty = [];
    if (Array.isArray(source.empty)) {
      for (const entry of source.empty) {
        try {
          if (!entry || typeof entry !== "object" || typeof entry.at !== "string" || !entry.at) continue;
          empty.push({
            at: entry.at,
            line: typeof entry.line === "number" && Number.isFinite(entry.line) ? entry.line : null,
            start: typeof entry.start === "string" ? entry.start : "",
            end: typeof entry.end === "string" ? entry.end : "",
            minutes: typeof entry.minutes === "number" && Number.isFinite(entry.minutes) ? entry.minutes : 0,
          });
        } catch (error) {
          continue;
        }
      }
    }
    const staleEmpty = [];
    if (Array.isArray(source.stale_empty)) {
      for (const entry of source.stale_empty) {
        try {
          if (!entry || typeof entry !== "object" || typeof entry.at !== "string" || !entry.at) continue;
          staleEmpty.push({
            at: entry.at,
            line: typeof entry.line === "number" && Number.isFinite(entry.line) ? entry.line : null,
            reason: typeof entry.reason === "string" && entry.reason.trim() ? entry.reason.trim() : "outside",
          });
        } catch (error) {
          continue;
        }
      }
    }
    const display =
      source.display && typeof source.display === "object"
        ? source.display
        : {};
    const covered = [];
    if (Array.isArray(source.covered)) {
      for (const entry of source.covered) {
        try {
          if (!entry || typeof entry !== "object") {
            continue;
          }
          const at =
            typeof entry.at === "string" ? entry.at : "";
          const text =
            typeof entry.text === "string"
              ? entry.text.trim()
              : "";
          if (!at || !text) {
            continue;
          }
          const session =
            entry.session && typeof entry.session === "object"
              ? entry.session
              : null;
          covered.push({
            at,
            text,
            line:
              typeof entry.line === "number" &&
              Number.isFinite(entry.line)
                ? entry.line
                : null,
            sessionName:
              session && typeof session.name === "string"
                ? session.name
                : "",
            sessionStart:
              session && typeof session.start === "string"
                ? session.start
                : "",
            sessionEnd:
              session && typeof session.end === "string"
                ? session.end
                : "",
          });
        } catch (error) {
          continue;
        }
      }
    }
    const outside = [];
    if (Array.isArray(source.outside)) {
      for (const entry of source.outside) {
        try {
          if (!entry || typeof entry !== "object") {
            continue;
          }
          const at =
            typeof entry.at === "string" ? entry.at : "";
          const text =
            typeof entry.text === "string"
              ? entry.text.trim()
              : "";
          if (!at || !text) {
            continue;
          }
          outside.push({
            at,
            text,
            line:
              typeof entry.line === "number" &&
              Number.isFinite(entry.line)
                ? entry.line
                : null,
            reason:
              typeof entry.reason === "string" &&
              entry.reason.trim()
                ? entry.reason.trim()
                : "no_span",
          });
        } catch (error) {
          continue;
        }
      }
    }
    return {
      noted: asCount(source.noted),
      noteworthy: asCount(source.noteworthy),
      emptyCount: asCount(source.empty_count),
      empty,
      staleEmpty,
      notedMinutes: asCount(source.noted_minutes),
      thresholdMinutes: threshold,
      summary:
        typeof display.summary === "string" &&
        display.summary.trim()
          ? display.summary
          : "",
      covered,
      outside,
    };
  } catch (error) {
    return null;
  }
}

function gapSectionLocateEmpty(row, decoded) {
  try {
    if (!row || row.kind !== "empty" || !decoded) return null;
    const pin = gapSectionColonPin(typeof row.hhmm === "string" ? row.hhmm : row.minutes);
    if (!pin) return null;
    const wanted = gapSectionCompactPin(pin);
    const entry = (Array.isArray(decoded.empty) ? decoded.empty : []).find((item) =>
      item && gapSectionCompactPin(item.at) === wanted,
    );
    if (entry) return { kind: "needs-note", entry };
    const stale = (Array.isArray(decoded.staleEmpty) ? decoded.staleEmpty : []).find((item) =>
      item && gapSectionCompactPin(item.at) === wanted,
    );
    return stale ? { kind: "stale-empty", entry: stale } : null;
  } catch (error) {
    return null;
  }
}

// Locate one parsed row by its canonical clock pin. Bob joins the pin, so a
// source line or edited phrase never changes a note's identity. Returns
// `{kind, ...}` or null when the row has no join data. Never throws.
function gapSectionLocateNote(row, segments, decoded, ribbon) {
  try {
    if (!row || row.kind !== "note") {
      return null;
    }
    const colon = gapSectionColonPin(
      typeof row.hhmm === "string" ? row.hhmm : row.minutes,
    );
    const list = Array.isArray(segments) ? segments : [];
    const notesOf = (segment) =>
      segment && Array.isArray(segment.notes)
        ? segment.notes
        : [];
    if (colon) {
      for (const segment of list) {
        if (!segment || segment.kind !== "gap") {
          continue;
        }
        for (const note of notesOf(segment)) {
          if (
            note &&
            gapSectionColonPin(note.at) === colon &&
            typeof note.start === "string" &&
            typeof note.end === "string"
          ) {
            return { kind: "attached", segment, note };
          }
        }
      }
    }
    const live =
      ribbon && ribbon.isToday === true && ribbon.live &&
      typeof ribbon.live === "object"
        ? ribbon.live
        : null;
    if (colon && live) {
      for (const note of notesOf(live)) {
        if (
          note &&
          gapSectionColonPin(note.at) === colon &&
          typeof note.start === "string" &&
          typeof note.end === "string"
        ) {
          return { kind: "attached", segment: live, note, live: true };
        }
      }
    }
    if (decoded && typeof decoded === "object") {
      const covered = Array.isArray(decoded.covered)
        ? decoded.covered
        : [];
      const outside = Array.isArray(decoded.outside)
        ? decoded.outside
        : [];
      if (colon) {
        for (const entry of covered) {
          if (entry && gapSectionColonPin(entry.at) === colon) {
            return { kind: "covered", entry };
          }
        }
        for (const entry of outside) {
          if (entry && gapSectionColonPin(entry.at) === colon) {
            return { kind: "outside", entry };
          }
        }
      }
    }
    return null;
  } catch (error) {
    return null;
  }
}

// An outside reason into its quiet label. Never throws.
function gapSectionOutsideLabel(reason) {
  try {
    const raw = String(reason == null ? "" : reason).trim();
    if (raw === "before_span") {
      return "before the first session";
    }
    if (raw === "after_span") {
      return "after the last session";
    }
    if (raw === "future") {
      return "in the future";
    }
    if (raw === "no_span") {
      return "no span that day";
    }
    if (raw) {
      return raw.replace(/_/g, " ");
    }
    return "no span that day";
  } catch (error) {
    return "no span that day";
  }
}

// One parsed row into paint: `tone` selects the row class, `pill` the
// extent chip, `label` the muted chip, and `pin` the quiet colon pin.
// Tones: `noted`, `covered`, `outside`, `muted` (diagnostics), `plain`
// (structural only: ring plus pin, no join data). Never throws.
function gapSectionRowPaint(row, located, options = {}) {
  try {
    if (!row || typeof row !== "object") {
      return { tone: "none", pill: null, label: null, pin: null };
    }
    const pin = row.kind === "note" || row.kind === "empty"
      ? gapSectionColonPin(typeof row.hhmm === "string" ? row.hhmm : row.minutes)
      : null;
    if (row.kind === "empty") {
      if (row.duplicatePin === true) {
        return { tone: "stale", pill: null, label: "duplicate · bob gaps sync", pin };
      }
      if (located && located.kind === "needs-note" && located.entry) {
        const entry = located.entry;
        const start = typeof entry.start === "string" ? entry.start : "";
        const end = typeof entry.end === "string" ? entry.end : "";
        const minutes = Number.isFinite(entry.minutes) ? entry.minutes : 0;
        const extent = start && end
          ? " · " + start + "–" + end + " · " + gapSectionFormatMinutes(minutes)
          : "";
        return { tone: "needs-note", pill: "needs a note" + extent, label: null, pin };
      }
      if (located && located.kind === "stale-empty" && located.entry) {
        const reason = typeof located.entry.reason === "string" && located.entry.reason.trim()
          ? located.entry.reason.trim()
          : "outside";
        return { tone: "stale", pill: null, label: reason + " · bob gaps sync", pin };
      }
      return { tone: "plain", pill: null, label: null, pin };
    }
    if (row.kind !== "note") {
      let label = "needs **HHMM** text";
      const reason =
        typeof row.malformedReason === "string"
          ? row.malformedReason
          : "";
      if (row.duplicatePin === true) {
        label = "duplicate pin \u2014 first owns the slice";
      } else if (row.tooLong === true) {
        label = "over 200 characters";
      } else if (reason === "indented") {
        label = "indented \u2014 column 0 only";
      }
      return { tone: "muted", pill: null, label, pin: null };
    }
    // Untouched diagnostics on a note row (a too-long or duplicate pin
    // bob reported): muted even with no join data, never silent.
    if (row.duplicatePin === true) {
      return {
        tone: "muted",
        pill: null,
        label: "duplicate pin \u2014 first owns the slice",
        pin,
      };
    }
    if (row.tooLong === true) {
      return {
        tone: "muted",
        pill: null,
        label: "over 200 characters",
        pin,
      };
    }
    if (!located || typeof located !== "object") {
      return { tone: "plain", pill: null, label: null, pin };
    }
    if (located.kind === "attached" && located.note) {
      const note = located.note;
      if (located.live === true) {
        const live = located.segment || {};
        const since = typeof live.since === "string"
          ? dayRibbonMinutes(live.since)
          : null;
        const liveMinutes = Number(live.minutes);
        const expectedEnd = since !== null && Number.isFinite(liveMinutes)
          ? since + liveMinutes
          : null;
        const noteEnd = typeof note.end === "string"
          ? dayRibbonMinutes(note.end)
          : null;
        const nowValue = Number(options && options.nowMinute);
        const asOfValue = Number(options && options.asOfMinute);
        if (
          expectedEnd !== null && noteEnd === expectedEnd &&
          Number.isFinite(nowValue) && Number.isFinite(asOfValue)
        ) {
          const elapsed = Math.max(0, Math.floor(nowValue - asOfValue));
          const bobMinutes = Math.max(0, Number(note.minutes) || 0);
          return {
            tone: "noted",
            pill: note.start + "\u2013now \u00b7 " +
              gapSectionFormatMinutes(bobMinutes + elapsed),
            label: null,
            pin,
            liveEdge: true,
          };
        }
      }
      const pill =
        note.start + "\u2013" + note.end + " \u00b7 " +
        gapSectionFormatMinutes(note.minutes);
      return { tone: "noted", pill, label: null, pin };
    }
    if (located.kind === "covered" && located.entry) {
      const name =
        typeof located.entry.sessionName === "string"
          ? located.entry.sessionName.trim()
          : "";
      return {
        tone: "covered",
        pill: null,
        label: name ? "covered by " + name : "covered",
        pin,
      };
    }
    if (located.kind === "outside" && located.entry) {
      return {
        tone: "outside",
        pill: null,
        label: gapSectionOutsideLabel(located.entry.reason),
        pin,
      };
    }
    return { tone: "plain", pill: null, label: null, pin };
  } catch (error) {
    return { tone: "none", pill: null, label: null, pin: null };
  }
}

// Unnoted gaps at or above the threshold into clickable ghost rows:
// `＋ 14:15–14:50 · 35m`. The pin is the gap start, the same identity
// `bob gaps note -a` takes. Never throws.
function gapSectionGhosts(segments, thresholdMinutes, live = null) {
  try {
    const threshold = Number(thresholdMinutes);
    if (!Number.isFinite(threshold) || threshold <= 0) {
      return [];
    }
    const list = Array.isArray(segments) ? segments : [];
    const ghosts = [];
    for (const segment of list) {
      try {
        if (!segment || segment.kind !== "gap") {
          continue;
        }
        const notes = Array.isArray(segment.notes)
          ? segment.notes
          : [];
        if (notes.length > 0) {
          continue;
        }
        const minutes = Number(segment.minutes);
        if (!Number.isFinite(minutes) || minutes < threshold) {
          continue;
        }
        const start =
          typeof segment.start === "string" ? segment.start : "";
        const end =
          typeof segment.end === "string" ? segment.end : "";
        const pin = gapSectionCompactPin(start);
        if (!start || !end || !pin) {
          continue;
        }
        ghosts.push({
          pin,
          start,
          end,
          minutes,
          label:
            "\uff0b " + start + "\u2013" + end + " \u00b7 " +
            gapSectionFormatMinutes(minutes),
        });
      } catch (error) {
        continue;
      }
    }
    if (live && live.kind === "open_gap") {
      try {
        const minutes = Number(live.minutes);
        const start = typeof live.since === "string" ? live.since : "";
        const pin = gapSectionCompactPin(start);
        if (pin && Number.isFinite(minutes) && minutes >= threshold) {
          ghosts.push({
            kind: "open",
            key: "live:" + start,
            pin,
            start,
            end: "now",
            minutes,
            label: "open · " + start + "–now · " + gapSectionFormatMinutes(minutes),
          });
        }
      } catch (error) {
        // A malformed live tail does not affect settled ghosts.
      }
    }
    return ghosts;
  } catch (error) {
    return [];
  }
}

function gapSectionGapForPin(pin, segments, live) {
  try {
    const minute = dayRibbonMinutes(gapSectionColonPin(pin));
    if (minute === null) return null;
    for (const segment of Array.isArray(segments) ? segments : []) {
      if (!segment || segment.kind !== "gap") continue;
      const start = dayRibbonMinutes(segment.start);
      const end = dayRibbonMinutes(segment.end);
      if (start !== null && end !== null && start <= minute && minute < end) {
        return {
          key: "gap:" + segment.start + ":" + segment.end,
          segment,
          live: false,
        };
      }
    }
    if (live && typeof live.since === "string") {
      const since = dayRibbonMinutes(live.since);
      if (since !== null && minute >= since) {
        return { key: "live:" + live.since, segment: live, live: true };
      }
    }
    return null;
  } catch (error) {
    return null;
  }
}

// Build row paint, ghosts, and heading summary from one pin-keyed snapshot.
// A pin-set mismatch makes only the affected gap plain while suppressing
// stale summary counts. Bob remains the source of every extent and duration.
function gapSectionPaintModel(options = {}) {
  try {
    const safe = options && typeof options === "object" ? options : {};
    const rows = Array.isArray(safe.rows) ? safe.rows : [];
    const ribbon = safe.ribbon && typeof safe.ribbon === "object" ? safe.ribbon : null;
    const segments = Array.isArray(ribbon && ribbon.segments) ? ribbon.segments : [];
    const decoded = safe.decoded && typeof safe.decoded === "object" ? safe.decoded : null;
    const live = ribbon && ribbon.isToday === true && ribbon.live &&
      typeof ribbon.live === "object" ? ribbon.live : null;
    const docPins = new Set();
    const bobPins = new Set();
    const collectBobPins = (items) => {
      for (const item of Array.isArray(items) ? items : []) {
        const pin = item && gapSectionColonPin(item.at);
        if (pin) bobPins.add(pin);
      }
    };
    for (const row of rows) {
      if (!row || (row.kind !== "note" && row.kind !== "empty")) continue;
      const pin = gapSectionColonPin(
        typeof row.hhmm === "string" ? row.hhmm : row.minutes,
      );
      if (pin) docPins.add(pin);
    }
    for (const segment of segments) collectBobPins(segment && segment.notes);
    collectBobPins(live && live.notes);
    collectBobPins(decoded && decoded.covered);
    collectBobPins(decoded && decoded.outside);
    collectBobPins(decoded && decoded.empty);
    collectBobPins(decoded && decoded.staleEmpty);
    const stalePins = new Set();
    for (const pin of docPins) if (!bobPins.has(pin)) stalePins.add(pin);
    for (const pin of bobPins) if (!docPins.has(pin)) stalePins.add(pin);
    const staleGaps = new Set();
    for (const pin of stalePins) {
      const gap = gapSectionGapForPin(pin, segments, live);
      if (gap) staleGaps.add(gap.key);
    }
    const nowValue = typeof safe.nowMinute === "string"
      ? dayRibbonMinutes(safe.nowMinute)
      : Number(safe.nowMinute);
    const asOfText = ribbon && ribbon.daySpan &&
      typeof dayRibbonAsOfMinute === "function"
        ? dayRibbonAsOfMinute(ribbon.daySpan, safe.fetchedAt)
        : "";
    const asOfValue = dayRibbonMinutes(asOfText);
    const paints = new Map();
    const firstPins = new Set();
    let liveEdgePill = false;
    for (const row of rows) {
      if (!row || !Number.isInteger(row.line)) continue;
      const pin = row.kind === "note"
        ? gapSectionColonPin(typeof row.hhmm === "string" ? row.hhmm : row.minutes)
        : row.kind === "empty"
          ? gapSectionColonPin(typeof row.hhmm === "string" ? row.hhmm : row.minutes)
        : null;
      let located = null;
      if (row.kind === "note" && pin && !firstPins.has(pin)) {
        firstPins.add(pin);
        located = gapSectionLocateNote(row, segments, decoded, ribbon);
      }
      if (row.kind === "empty") located = gapSectionLocateEmpty(row, decoded);
      const rowGap = pin ? gapSectionGapForPin(pin, segments, live) : null;
      const staleRow = Boolean(rowGap && staleGaps.has(rowGap.key));
      const paint = gapSectionRowPaint(row, staleRow ? null : located, {
        nowMinute: nowValue,
        asOfMinute: asOfValue,
      });
      paints.set(row.line, paint);
      if (paint && paint.liveEdge === true) liveEdgePill = true;
    }
    const threshold = decoded && Number.isFinite(decoded.thresholdMinutes)
      ? decoded.thresholdMinutes
      : null;
    const emptyRows = rows.filter((row) => row && row.kind === "empty");
    const ghosts = threshold === null
      ? []
      : gapSectionGhosts(segments, threshold, live).filter((ghost) => {
        if (ghost.kind === "open") return !staleGaps.has(ghost.key);
        const key = "gap:" + ghost.start + ":" + ghost.end;
        if (staleGaps.has(key)) return false;
        return !emptyRows.some((row) => {
          const pin = gapSectionColonPin(typeof row.hhmm === "string" ? row.hhmm : row.minutes);
          const gap = pin ? gapSectionGapForPin(pin, segments, live) : null;
          return Boolean(gap && !gap.live && gap.key === key);
        });
      });
    return {
      paints,
      ghosts,
      summary: stalePins.size === 0 && decoded && typeof decoded.summary === "string"
        ? decoded.summary
        : "",
      liveEdgePill,
      stalePins,
      staleGaps,
      liveTailStale: Boolean(live && staleGaps.has("live:" + live.since)),
    };
  } catch (error) {
    return {
      paints: new Map(),
      ghosts: [],
      summary: "",
      liveEdgePill: false,
      stalePins: new Set(),
      staleGaps: new Set(),
      liveTailStale: false,
    };
  }
}

// Listener-free extent pill: an empty `span.bob-gap-pill` with an
// accessible label and a `data-bob-gap-pill` attribute for CSS `::after`
// words, so copying a row never picks up the paint. `doc` provides
// `createElement` so tests can pass a fake document. Never throws: bad
// input yields null.
function buildGapSectionPillElement(doc, options) {
  try {
    if (!doc || typeof doc.createElement !== "function") {
      return null;
    }
    const opts =
      options && typeof options === "object" ? options : {};
    const tone = typeof opts.tone === "string" ? opts.tone : "";
    if (
      tone !== "noted" &&
      tone !== "covered" &&
      tone !== "outside" &&
      tone !== "muted" &&
      tone !== "needs-note" &&
      tone !== "stale"
    ) {
      return null;
    }
    const text =
      typeof opts.text === "string" ? opts.text.trim() : "";
    if (!text) {
      return null;
    }
    const span = doc.createElement("span");
    span.setAttribute(
      "class",
      "bob-gap-pill bob-gap-pill--" + tone,
    );
    span.setAttribute("role", "img");
    span.setAttribute("aria-label", text.replace(/:{2,}/g, ":"));
    span.setAttribute("data-tooltip-position", "top");
    span.setAttribute("data-bob-gap-pill", text.replace(/:{2,}/g, ":"));
    try {
      span.textContent = "";
    } catch (error) {
      // An empty host still renders.
    }
    return span;
  } catch (error) {
    return null;
  }
}

// Listener-free heading chip carrying bob's `display.summary` verbatim
// (`◦ 4 of 8 noted · 4h 55m of 7h 05m`). Never throws.
function buildGapSectionHeadingChipElement(doc, summary) {
  try {
    if (!doc || typeof doc.createElement !== "function") {
      return null;
    }
    if (typeof summary !== "string" || summary.trim() === "") {
      return null;
    }
    const clean = String(summary).replace(/:{2,}/g, ":");
    const span = doc.createElement("span");
    span.setAttribute("class", "bob-gap-heading-chip");
    span.setAttribute("role", "img");
    span.setAttribute("aria-label", clean);
    span.setAttribute("data-tooltip-position", "top");
    span.setAttribute("data-bob-gap-heading-summary", clean);
    try {
      span.textContent = "";
    } catch (error) {
      // An empty host still renders.
    }
    return span;
  } catch (error) {
    return null;
  }
}

// Quiet colon pin for the Live Preview replace widget: the source keeps
// `- **0845**`, the line shows `11:15`. The widget text is the pin, so a
// copy carries the same minute in colon form. Never throws.
function buildGapSectionPinElement(doc, colonText) {
  try {
    if (!doc || typeof doc.createElement !== "function") {
      return null;
    }
    if (!/^\d{2}:\d{2}$/.test(String(colonText || ""))) {
      return null;
    }
    const span = doc.createElement("span");
    span.setAttribute("class", "bob-gap-pin");
    span.setAttribute("aria-label", "Gap note pin " + colonText);
    try {
      span.textContent = String(colonText);
    } catch (error) {
      return null;
    }
    return span;
  } catch (error) {
    return null;
  }
}

// Ghost row widget content: a quiet clickable row. `onOpen` receives
// `{pin}` and opens the Gap Note card; binding lives here so Live
// Preview and Reading share one shape. Never throws: a missing `onOpen`
// still renders an inert row.
function buildGapSectionGhostElement(doc, ghost, onOpen) {
  try {
    if (!doc || typeof doc.createElement !== "function") {
      return null;
    }
    if (!ghost || typeof ghost !== "object") {
      return null;
    }
    const label =
      typeof ghost.label === "string" && ghost.label.trim()
        ? ghost.label
        : "";
    const pin =
      typeof ghost.pin === "string" && ghost.pin.trim()
        ? ghost.pin.trim()
        : "";
    if (!label || !pin) {
      return null;
    }
    const open = ghost.kind === "open";
    const row = doc.createElement("div");
    row.setAttribute("class", open ? "bob-gap-open" : "bob-gap-ghost");
    row.setAttribute(
      "aria-label",
      open
        ? label
        : "Note gap " + String(ghost.start || "") + " to " + String(ghost.end || ""),
    );
    if (!open) {
      row.setAttribute("role", "button");
      row.setAttribute("tabindex", "0");
      row.setAttribute("data-bob-gap-ghost-pin", pin);
    }
    try {
      row.textContent = label;
    } catch (error) {
      return null;
    }
    if (open) return row;
    const fire = () => {
      try {
        if (typeof onOpen === "function") {
          onOpen({ pin });
        }
      } catch (error) {
        // Card opens are best-effort.
      }
    };
    try {
      if (typeof row.addEventListener === "function") {
        row.addEventListener("click", (event) => {
          try {
            if (event && typeof event.preventDefault === "function") {
              event.preventDefault();
            }
            if (event && typeof event.stopPropagation === "function") {
              event.stopPropagation();
            }
          } catch (error) {
            // Event hygiene is best-effort.
          }
          fire();
        });
        row.addEventListener("keydown", (event) => {
          try {
            const key =
              event && typeof event.key === "string"
                ? event.key
                : "";
            if (key === "Enter" || key === " ") {
              if (typeof event.preventDefault === "function") {
                event.preventDefault();
              }
              fire();
            }
          } catch (error) {
            // Key handling is best-effort.
          }
        });
      }
    } catch (error) {
      // An inert row still renders.
    }
    return row;
  } catch (error) {
    return null;
  }
}
