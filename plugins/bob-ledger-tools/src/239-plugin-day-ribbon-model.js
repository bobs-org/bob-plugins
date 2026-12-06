// Shared day-ribbon model: pure selection of bob's `day_span` block and
// its presentation helpers. Bob owns every value; this file only selects
// the requested day's block, decodes it defensively, and arranges supplied
// labels, fills, and quality information for the painter. Time-to-pixel
// projection and segment styling live in the render fragment; gap totals,
// rankings, coverage, and typicals are never derived here.
// Never throws into Obsidian.
function dayRibbonMinutes(text) {
  try {
    const match = typeof text === "string" ? /^(\d{2}):(\d{2})$/.exec(text) : null;
    if (!match) return null;
    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
    if (hours < 0 || hours > 24 || minutes < 0 || minutes > 59) return null;
    if (hours === 24 && minutes !== 0) return null;
    return hours * 60 + minutes;
  } catch (error) {
    return null;
  }
}

// Select only `report.day_spans`' matching date with supported version 1.
// Absent blocks, unknown versions/states, malformed optional fields, and
// older bob degrade to null so the existing strip keeps working.
// Never manufactures zero and never borrows another date's block.
function dayRibbonSelectDaySpan(report, day) {
  try {
    if (!report || typeof report !== "object") return null;
    if (!dayStripDateParts(day)) return null;
    const blocks = Array.isArray(report.day_spans) ? report.day_spans : null;
    if (!blocks) return null;
    const block = blocks.find((candidate) =>
      candidate && typeof candidate === "object" && candidate.date === day) || null;
    if (!block) return null;
    if (block.version !== 1) return null;
    const state = typeof block.state === "string" ? block.state : "";
    if (state !== "none" && state !== "not_started" && state !== "running" &&
      state !== "open_gap" && state !== "closed") return null;
    const span = block.span && typeof block.span === "object" ? block.span : null;
    if (span) {
      const start = dayRibbonMinutes(span.start);
      const end = dayRibbonMinutes(span.end);
      if (start === null || end === null) return null;
    } else if (state === "running" || state === "open_gap" || state === "closed") {
      return null;
    }
    const segments = Array.isArray(block.segments) ? block.segments : [];
    const display = block.display && typeof block.display === "object" ? block.display : {};
    return {
      version: 1,
      date: block.date,
      state,
      quality: typeof block.quality === "string" ? block.quality : "ok",
      asOf: typeof block.as_of === "string" ? block.as_of : "",
      span: span
        ? {
          start: span.start,
          end: span.end,
          minutes: typeof span.minutes === "number" && Number.isFinite(span.minutes) ? span.minutes : null,
        }
        : null,
      tracked: block.tracked && typeof block.tracked === "object" ? block.tracked : null,
      gaps: block.gaps && typeof block.gaps === "object" ? block.gaps : null,
      coverageBp: typeof block.coverage_bp === "number" && Number.isFinite(block.coverage_bp) ? block.coverage_bp : null,
      live: block.live && typeof block.live === "object" ? block.live : null,
      gapNotes: dayRibbonDecodeGapNotes(block),
      gap_notes: block.gap_notes && typeof block.gap_notes === "object" ? block.gap_notes : null,
      segments,
      display: {
        span: typeof display.span === "string" ? display.span : "",
        tracked: typeof display.tracked === "string" ? display.tracked : "",
        gaps: typeof display.gaps === "string" ? display.gaps : "",
        coverage: typeof display.coverage === "string" ? display.coverage : "",
        open: typeof display.open === "string" ? display.open : "",
        openHint: typeof display.open_hint === "string" ? display.open_hint : "",
        summary: typeof display.summary === "string" ? display.summary : "",
      },
      warnings: Array.isArray(block.warnings) ? block.warnings : [],
    };
  } catch (error) {
    return null;
  }
}

function dayRibbonAsOfMinute(daySpan, fallbackFetchedAt) {
  try {
    const raw = daySpan && typeof daySpan.asOf === "string" && daySpan.asOf ? daySpan.asOf : "";
    if (raw) {
      const parsed = new Date(raw);
      if (Number.isFinite(parsed.getTime())) {
        return String(parsed.getHours()).padStart(2, "0") + ":" + String(parsed.getMinutes()).padStart(2, "0");
      }
    }
    return dayStripAsOf(fallbackFetchedAt, true);
  } catch (error) {
    return "";
  }
}

// Today-only `┄ +<open display> open` hint beneath GAPS. Parallel to
// `dayStripOffClockHint`; its own keyboard stop opens Stats with D pinned
// and `gaps` focused. Null on past days, without a live open gap, or when
// bob reports no open display.
function dayRibbonOpenHint(daySpan, day, localToday) {
  try {
    if (!daySpan || typeof daySpan !== "object") return null;
    if (!day || !localToday || day !== localToday) return null;
    const live = daySpan.live && typeof daySpan.live === "object" ? daySpan.live : null;
    if (!live || live.kind !== "open_gap") return null;
    const minutes = typeof live.minutes === "number" && Number.isFinite(live.minutes) ? live.minutes : null;
    if (minutes === null || minutes < 0) return null;
    const openDisplay = daySpan.display && typeof daySpan.display.open === "string"
      ? daySpan.display.open.trim()
      : "";
    if (!openDisplay || openDisplay === "–") return null;
    return {
      display: openDisplay,
      minutes,
      fill: typeof live.fill === "string" && live.fill ? live.fill : "",
      since: typeof live.since === "string" ? live.since : "",
    };
  } catch (error) {
    return null;
  }
}

function dayRibbonSegmentKind(segment) {
  try {
    const kind = segment && typeof segment.kind === "string" ? segment.kind : "";
    return kind === "session" || kind === "gap" ? kind : "";
  } catch (error) {
    return "";
  }
}

// Additive Gap Note slices from bob's `segments[].notes` / `live.notes`.
// Unknown or empty payloads degrade to [] so older bob stays silent.
function dayRibbonDecodeNotes(raw) {
  try {
    if (!Array.isArray(raw)) return [];
    const notes = [];
    for (const note of raw) {
      if (!note || typeof note !== "object") continue;
      const at = typeof note.at === "string" ? note.at : "";
      const text = typeof note.text === "string" ? note.text.trim() : "";
      if (!at || !text) continue;
      const start = typeof note.start === "string" ? note.start : "";
      const end = typeof note.end === "string" ? note.end : "";
      const minutes = typeof note.minutes === "number" && Number.isFinite(note.minutes) ? note.minutes : 0;
      const line = typeof note.line === "number" && Number.isFinite(note.line) ? note.line : null;
      notes.push({ at, text, start, end, minutes, line });
    }
    return notes;
  } catch (error) {
    return [];
  }
}

function dayRibbonDecodeGapNotes(block) {
  try {
    const source = block && block.gap_notes && typeof block.gap_notes === "object" ? block.gap_notes : null;
    if (!source) return null;
    const noted = typeof source.noted === "number" && Number.isFinite(source.noted) ? source.noted : 0;
    const noteworthy = typeof source.noteworthy === "number" && Number.isFinite(source.noteworthy)
      ? source.noteworthy
      : 0;
    const emptyCount = typeof source.empty_count === "number" && Number.isFinite(source.empty_count)
      ? Math.max(0, Math.floor(source.empty_count))
      : 0;
    const empty = Array.isArray(source.empty)
      ? source.empty.filter((entry) => entry && typeof entry === "object" && typeof entry.at === "string")
        .map((entry) => ({
          at: entry.at,
          line: typeof entry.line === "number" && Number.isFinite(entry.line) ? entry.line : null,
          start: typeof entry.start === "string" ? entry.start : "",
          end: typeof entry.end === "string" ? entry.end : "",
          minutes: typeof entry.minutes === "number" && Number.isFinite(entry.minutes) ? entry.minutes : 0,
        }))
      : [];
    const staleEmpty = Array.isArray(source.stale_empty)
      ? source.stale_empty.filter((entry) => entry && typeof entry === "object" && typeof entry.at === "string")
        .map((entry) => ({
          at: entry.at,
          line: typeof entry.line === "number" && Number.isFinite(entry.line) ? entry.line : null,
          reason: typeof entry.reason === "string" && entry.reason.trim() ? entry.reason.trim() : "outside",
        }))
      : [];
    if (!(noted > 0) && !(noteworthy > 0) && !(emptyCount > 0) && empty.length === 0 && staleEmpty.length === 0) return null;
    const display = source.display && typeof source.display === "object" ? source.display : {};
    return {
      noted,
      noteworthy,
      emptyCount,
      empty,
      staleEmpty,
      notedMinutes: typeof source.noted_minutes === "number" && Number.isFinite(source.noted_minutes)
        ? source.noted_minutes
        : 0,
      summary: typeof display.summary === "string" ? display.summary : "",
    };
  } catch (error) {
    return null;
  }
}

function dayRibbonNotesSuffix(notes) {
  try {
    const texts = (Array.isArray(notes) ? notes : [])
      .map((note) => note && typeof note.text === "string" ? note.text.trim() : "")
      .filter(Boolean);
    if (!texts.length) return "";
    return " · ◦ " + texts.join(" · ◦ ");
  } catch (error) {
    return "";
  }
}

function dayRibbonNotedCaption(gapNotes) {
  try {
    if (!gapNotes) return "";
    const parts = [];
    if (gapNotes.noted > 0) parts.push("◦ " + gapNotes.noted + " noted");
    if (gapNotes.emptyCount > 0) parts.push("· " + gapNotes.emptyCount + " needs note");
    return parts.join(" ");
  } catch (error) {
    return "";
  }
}

function dayRibbonNotedOfLabel(gapNotes) {
  try {
    if (!gapNotes || !(gapNotes.noted > 0)) return "";
    if (gapNotes.noteworthy > 0) return "◦ " + gapNotes.noted + " of " + gapNotes.noteworthy;
    return dayRibbonNotedCaption(gapNotes);
  } catch (error) {
    return "";
  }
}

function dayRibbonPinFromClock(clock) {
  try {
    const raw = typeof clock === "string" ? clock : "";
    if (!raw) return "";
    if (typeof gapNotesParsePin === "function") {
      const minutes = gapNotesParsePin(raw);
      if (minutes !== null && typeof gapNotesFormatHhmm === "function") return gapNotesFormatHhmm(minutes);
    }
    const match = /^(\d{1,2}):(\d{2})$/.exec(raw) || /^(\d{3,4})$/.exec(raw);
    if (!match) return "";
    if (match[2] !== undefined) {
      return String(Number(match[1])).padStart(2, "0") + match[2];
    }
    return match[1].padStart(4, "0");
  } catch (error) {
    return "";
  }
}

function dayRibbonPinFor(target) {
  try {
    const notes = target && Array.isArray(target.notes) ? target.notes : [];
    const first = notes.find((note) => note && note.at);
    const clock = first && first.at
      ? first.at
      : (target && (target.start || target.since) ? (target.start || target.since) : "");
    return dayRibbonPinFromClock(clock);
  } catch (error) {
    return "";
  }
}

function dayRibbonNotesKey(notes) {
  try {
    return (Array.isArray(notes) ? notes : [])
      .map((note) => (note && note.at ? note.at : "") + ":" + (note && note.text ? note.text : ""))
      .join("/");
  } catch (error) {
    return "";
  }
}

// Exact tooltip copy deck from the Gap Time design. Today appends the
// `click to copy` suffix only when a fill exists. The open-gap tooltip
// explains that it counts once the next session starts. Noted gaps
// insert `· ◦ <text>` before the fill suffix.
function dayRibbonGapTooltip(segment, isToday) {
  try {
    const start = segment && typeof segment.start === "string" ? segment.start : "";
    const end = segment && typeof segment.end === "string" ? segment.end : "";
    const minutes = segment && typeof segment.minutes === "number" && Number.isFinite(segment.minutes)
      ? segment.minutes
      : null;
    const display = minutes === null ? "" : minutes >= 60
      ? Math.floor(minutes / 60) + "h " + String(minutes % 60).padStart(2, "0") + "m"
      : minutes + "m";
    let text = "Gap " + start + "–" + end + (display ? " · " + display : "");
    text += dayRibbonNotesSuffix(segment && segment.notes);
    const fill = segment && typeof segment.fill === "string" ? segment.fill : "";
    if (isToday && fill) text += " · click to copy " + fill;
    return text;
  } catch (error) {
    return "Gap";
  }
}

function dayRibbonOpenTooltip(live, isToday) {
  try {
    const since = live && typeof live.since === "string" ? live.since : "";
    const minutes = live && typeof live.minutes === "number" && Number.isFinite(live.minutes) ? live.minutes : null;
    const display = minutes === null ? "" : minutes >= 60
      ? Math.floor(minutes / 60) + "h " + String(minutes % 60).padStart(2, "0") + "m"
      : minutes + "m";
    let text = "Open gap since " + since + (display ? " · " + display : "") +
      " · counts once the next session starts";
    text += dayRibbonNotesSuffix(live && live.notes);
    const fill = live && typeof live.fill === "string" ? live.fill : "";
    if (isToday && fill) text += " · click to copy " + fill;
    return text;
  } catch (error) {
    return "Open gap";
  }
}

function dayRibbonSessionTooltip(segment, isToday) {
  try {
    const name = segment && typeof segment.name === "string" && segment.name ? segment.name : "Session";
    const start = segment && typeof segment.start === "string" ? segment.start : "";
    const end = segment && typeof segment.end === "string" ? segment.end : "";
    const minutes = segment && typeof segment.minutes === "number" && Number.isFinite(segment.minutes)
      ? segment.minutes
      : null;
    const display = minutes === null ? "" : minutes + "m";
    const clock = segment && typeof segment.clock === "string" ? segment.clock : "worked";
    const root = segment && typeof segment.root === "string" && segment.root ? segment.root : "";
    const type = segment && typeof segment.type === "string" && segment.type ? segment.type : "";
    const running = Boolean(segment && segment.running === true);
    const label = root || type;
    if (running) return name + " running since " + start + (display ? " · " + display + " so far" : " · so far");
    let text = name + " " + start + "–" + end + (display ? " · " + display : "");
    if (clock === "off-clock" || clock === "off_clock" || clock === "off") {
      text = "◌ " + text + " off-clock" + (label ? " · " + label : "");
    } else if (label) {
      text += " · " + label;
    }
    void isToday;
    return text;
  } catch (error) {
    return "Session";
  }
}

// Build the shared ribbon model for one day. Accepted intervals and
// displays arrive computed; only presentation (legend copy, live minute,
// tooltips) is derived. Never throws.
function dayRibbonBuild(report, day, context) {
  try {
    const safeContext = context && typeof context === "object" ? context : {};
    const localToday = typeof safeContext.localToday === "string" ? safeContext.localToday : "";
    const daySpan = dayRibbonSelectDaySpan(report, day);
    if (!daySpan || !daySpan.span) {
      return { present: false, daySpan: null, isToday: day === localToday, reason: daySpan ? "no-span" : "absent" };
    }
    const isToday = day === localToday && Boolean(localToday);
    const liveMinute = isToday
      ? (typeof safeContext.liveMinuteOverride === "string" && safeContext.liveMinuteOverride
        ? safeContext.liveMinuteOverride
        : dayRibbonAsOfMinute(daySpan, safeContext.fetchedAt))
      : "";
    const legendLeft = (daySpan.span.start || "") + " → " + (daySpan.span.end || "") +
      (daySpan.display.span ? " · span " + daySpan.display.span : "");
    let legendRight = "";
    if (isToday) {
      const coverage = daySpan.quality === "partial" ? "◆" : daySpan.display.coverage;
      legendRight = [coverage ? coverage + " tracked" : "", "so far", liveMinute].filter(Boolean).join(" · ");
    } else {
      const coverage = daySpan.quality === "partial" ? "◆" : daySpan.display.coverage;
      legendRight = coverage ? coverage + " tracked" : "";
    }
    const segments = (Array.isArray(daySpan.segments) ? daySpan.segments : []).map((segment, index) => {
      if (!segment || typeof segment !== "object") return null;
      const kind = dayRibbonSegmentKind(segment);
      if (!kind) return null;
      const notes = kind === "gap" ? dayRibbonDecodeNotes(segment.notes) : [];
      return {
        index,
        kind,
        start: typeof segment.start === "string" ? segment.start : "",
        end: typeof segment.end === "string" ? segment.end : "",
        minutes: typeof segment.minutes === "number" && Number.isFinite(segment.minutes) ? segment.minutes : 0,
        clock: typeof segment.clock === "string" ? segment.clock : (kind === "session" ? "worked" : ""),
        name: typeof segment.name === "string" ? segment.name : "",
        root: typeof segment.root === "string" ? segment.root : "",
        type: typeof segment.type === "string" ? segment.type : "",
        hue: typeof segment.hue === "string" ? segment.hue : (segment.hue === null ? null : ""),
        line: typeof segment.line === "number" && Number.isFinite(segment.line) ? segment.line : null,
        fill: typeof segment.fill === "string" ? segment.fill : "",
        labelled: segment.labelled === true,
        running: segment.running === true,
        rank: typeof segment.rank === "number" ? segment.rank : null,
        notes,
        tooltip: kind === "gap"
          ? dayRibbonGapTooltip({ ...segment, notes }, isToday)
          : dayRibbonSessionTooltip(segment, isToday),
      };
    }).filter(Boolean);
    const openHint = dayRibbonOpenHint(daySpan, day, localToday);
    const live = daySpan.live && typeof daySpan.live === "object" ? daySpan.live : null;
    const liveNotes = live ? dayRibbonDecodeNotes(live.notes) : [];
    const openTooltip = live && (live.kind === "open_gap" || live.kind === "open") && isToday
      ? dayRibbonOpenTooltip({ ...live, notes: liveNotes }, isToday)
      : "";
    const gapNotes = daySpan.gapNotes || dayRibbonDecodeGapNotes(daySpan);
    return {
      present: true,
      daySpan,
      isToday,
      liveMinute,
      legendLeft,
      legendRight,
      summary: daySpan.display.summary || "",
      state: daySpan.state,
      quality: daySpan.quality,
      segments,
      openHint,
      gapNotes: gapNotes || null,
      live: live
        ? {
          kind: typeof live.kind === "string" ? live.kind : "",
          since: typeof live.since === "string" ? live.since : "",
          minutes: typeof live.minutes === "number" && Number.isFinite(live.minutes) ? live.minutes : null,
          fill: typeof live.fill === "string" ? live.fill : "",
          line: typeof live.line === "number" && Number.isFinite(live.line) ? live.line : null,
          notes: liveNotes,
          tooltip: openTooltip,
        }
        : null,
      coverageDisplay: daySpan.display.coverage || "",
    };
  } catch (error) {
    return { present: false, daySpan: null, isToday: false, reason: "error" };
  }
}

// Paint deduplication key: a changed gap fill, live minute, toggle, lane
// state, or warning must repaint even when fact values are unchanged.
// Supplied settled totals stay authoritative; the key never recomputes them.
function dayRibbonDedupKey(ribbon, view, ribbonEnabled, liveMinuteOverride) {
  try {
    if (!ribbon || ribbon.present !== true || !ribbon.daySpan) {
      return "absent:" + String(view || "") + ":" + (ribbonEnabled === false ? "off" : "on");
    }
    const daySpan = ribbon.daySpan;
    const segments = Array.isArray(ribbon.segments) ? ribbon.segments : [];
    const live = ribbon.live && typeof ribbon.live === "object" ? ribbon.live : null;
    const warnings = Array.isArray(daySpan.warnings) ? daySpan.warnings : [];
    const liveMinute = typeof liveMinuteOverride === "string" && liveMinuteOverride
      ? liveMinuteOverride
      : (ribbon.liveMinute || "");
    return [
      daySpan.date,
      daySpan.state,
      daySpan.quality,
      daySpan.span ? daySpan.span.start + "-" + daySpan.span.end : "",
      segments.map((segment) =>
        [segment.kind, segment.start, segment.end, segment.clock, segment.fill || "",
          segment.labelled ? "L" : "", segment.running ? "R" : "", segment.line === null ? "" : segment.line,
          dayRibbonNotesKey(segment.notes)].join(",")).join(";"),
      live ? [live.kind, live.since, live.minutes, live.fill || "", dayRibbonNotesKey(live.notes)].join(",") : "",
      ribbon.gapNotes ? [ribbon.gapNotes.noted, ribbon.gapNotes.noteworthy, ribbon.gapNotes.emptyCount || 0].join(",") : "",
      liveMinute,
      daySpan.display ? [daySpan.display.coverage, daySpan.display.gaps, daySpan.display.open].join(",") : "",
      warnings.map((warning) =>
        warning && typeof warning === "object"
          ? [warning.code || "", warning.line === undefined ? "" : warning.line, warning.message || ""].join(",")
          : String(warning)).join(";"),
      String(view || ""),
      ribbonEnabled === false ? "off" : "on",
    ].join("|");
  } catch (error) {
    return "error";
  }
}
