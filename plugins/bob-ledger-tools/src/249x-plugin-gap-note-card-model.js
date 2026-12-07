// Gap Note card model: pure offer/request normalization, receipt copy,
// refusal teaching, daily paths, and `bob gaps note` spawn shapes. DOM-free
// so the card modal and its tests share one implementation.

const GAP_NOTE_RECALL_KIND = "gap";
const GAP_NOTES_API_VERSION = 3;
const GAP_NOTE_MAX_CHARS = 200;

function gapNoteNormalizeBead(bead) {
  if (!bead || typeof bead !== "object") return null;
  const name = String(bead.name == null ? "" : bead.name).trim();
  const start = String(bead.start == null ? "" : bead.start).trim();
  const end = String(bead.end == null ? "" : bead.end).trim();
  if (!name || !start || !end) return null;
  const normalized = { name, start, end };
  if (bead.clock !== undefined) normalized.clock = String(bead.clock);
  if (bead.hue !== undefined) normalized.hue = String(bead.hue);
  if (bead.running === true) normalized.running = true;
  return Object.freeze(normalized);
}

function gapNoteNormalizeOffer(raw) {
  const source = raw && typeof raw === "object" && raw.offer && typeof raw.offer === "object" ? raw.offer : raw;
  if (!source || typeof source !== "object") return null;
  const key = String(source.key == null ? "" : source.key).trim();
  const date = String(source.date == null ? "" : source.date).trim();
  const pin = String(source.pin == null ? "" : source.pin).trim();
  const display = source.display && typeof source.display === "object" ? source.display : null;
  const kicker = display ? String(display.kicker == null ? "" : display.kicker).trim() : "";
  const prompt = display ? String(display.prompt == null ? "" : display.prompt).trim() : "";
  const hint = display ? String(display.hint == null ? "" : display.hint).trim() : "";
  if (!key || !/^\d{4}-\d{2}-\d{2}@\d{4}$/.test(key)) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const minutes = gapNotesParsePin(pin);
  if (minutes === null) return null;
  if (!kicker || !prompt) return null;
  const start = String(source.start == null ? "" : source.start).trim();
  const end = String(source.end == null ? "" : source.end).trim();
  if (!start || !end) return null;
  const normalizedMinutes = Number(source.minutes);
  if (!Number.isFinite(normalizedMinutes) || normalizedMinutes <= 0) return null;
  return Object.freeze({
    key,
    date,
    pin: gapNotesFormatHhmm(minutes),
    start,
    end,
    open: source.open === true,
    minutes: normalizedMinutes,
    fill: typeof source.fill === "string" && source.fill ? source.fill : "x=~" + gapNotesFormatHhmm(minutes),
    before: gapNoteNormalizeBead(source.before),
    after: gapNoteNormalizeBead(source.after),
    display: Object.freeze({ kicker, prompt, hint }),
  });
}

function gapNoteNormalizeDate(value) {
  const text = String(value == null ? "" : value).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const year = Number(text.slice(0, 4));
  const month = Number(text.slice(5, 7));
  const day = Number(text.slice(8, 10));
  const check = new Date(year, month - 1, day);
  if (check.getFullYear() !== year || check.getMonth() + 1 !== month || check.getDate() !== day) return null;
  return text;
}

function gapNoteOpenRequest(args) {
  const input = args && typeof args === "object" ? args : {};
  if (input.offer) {
    const offer = gapNoteNormalizeOffer(input.offer);
    return offer ? Object.freeze({ kind: "offer", offer }) : null;
  }
  const date = gapNoteNormalizeDate(input.date);
  const pin = typeof input.pin === "string" || Number.isInteger(input.pin) ? gapNotesParsePin(input.pin) : null;
  if (!date || pin === null) return null;
  const request = { kind: "pin", date, pin: gapNotesFormatHhmm(pin) };
  const gap = gapNoteNormalizePinGap(input.gap);
  if (gap) {
    request.start = gap.start;
    request.end = gap.end;
    request.display = gap.display;
    request.minutes = gap.minutes;
    request.open = gap.open;
    if (gap.before) request.before = gap.before;
    if (gap.after) request.after = gap.after;
  }
  if (typeof input.initialText === "string" && input.initialText.trim()) {
    request.initialText = input.initialText.trim();
  }
  return Object.freeze(request);
}

// Gap geometry resolved from `bob gaps list -D DATE -f json` for a pin
// request: the full kicker and neighbour mini-ribbon without an offer.
// Invalid shapes are dropped so the card falls back to the pin kicker.
function gapNoteNormalizePinGap(input) {
  if (!input || typeof input !== "object") return null;
  const start = typeof input.start === "string" ? input.start.trim() : "";
  const end = typeof input.end === "string" ? input.end.trim() : "";
  const display = typeof input.display === "string" ? input.display.trim() : "";
  if (!/^\d{1,2}:\d{2}$/.test(start) || gapNotesWallMinutes(start) === null) return null;
  if (end !== "now" && (!/^\d{1,2}:\d{2}$/.test(end) || gapNotesWallMinutes(end) === null)) return null;
  if (!display) return null;
  const minutes = Number(input.minutes);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  return Object.freeze({
    start,
    end,
    display,
    minutes,
    open: input.open === true,
    before: gapNoteNormalizeBead(input.before),
    after: gapNoteNormalizeBead(input.after),
  });
}

function gapNotePinContextKicker(request) {
  if (!request || typeof request !== "object" || request.kind !== "pin") return null;
  if (typeof request.start !== "string" || !request.start) return null;
  if (typeof request.end !== "string" || !request.end) return null;
  if (typeof request.display !== "string" || !request.display) return null;
  return `GAP · ${request.start}–${request.end} · ${request.display}`;
}

function gapNoteCardDate(request) {
  if (!request || typeof request !== "object") return null;
  if (request.kind === "offer") return request.offer.date;
  if (request.kind === "pin") return request.date;
  return null;
}

function gapNoteCardPin(request) {
  if (!request || typeof request !== "object") return null;
  if (request.kind === "offer") return request.offer.pin;
  if (request.kind === "pin") return request.pin;
  return null;
}

function gapNoteDailyPathForDate(app, dateText) {
  try {
    const date = gapNoteNormalizeDate(dateText);
    if (!date) return null;
    const atNoon = new Date(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), 12);
    if (typeof todayDailyPath !== "function") return null;
    const options = typeof getDailyNotesOptions === "function" ? getDailyNotesOptions(app) : {};
    return todayDailyPath(atNoon, options || {});
  } catch (_error) {
    return null;
  }
}

function gapNoteIsTodayDate(dateText, now = new Date()) {
  try {
    const date = gapNoteNormalizeDate(dateText);
    if (!date) return false;
    const pad = (value) => String(value).padStart(2, "0");
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    return date === today;
  } catch (_error) {
    return false;
  }
}

function gapNoteFillText(pin) {
  const minutes = gapNotesParsePin(pin);
  if (minutes === null) return null;
  return "x=~" + gapNotesFormatHhmm(minutes);
}

function gapNoteReceiptText(note) {
  if (!note || typeof note !== "object") return null;
  const text = String(note.text == null ? "" : note.text).trim();
  const start = String(note.start == null ? "" : note.start).trim();
  const end = String(note.end == null ? "" : note.end).trim();
  if (!text || !start || !end) return null;
  return `◦ Noted ${start}–${end} · ${text}`;
}

function gapNoteRefusalMessage(code, fallback) {
  const messages = {
    gap_note_pin_covered: "That minute is inside a session now — the note stays covered, nothing written.",
    gap_note_outside_span: "That pin is not on a gap — pick a gap pin, nothing written.",
    gap_note_future: "Future notes cannot hold Gap Notes — nothing written.",
    gap_note_empty: "A gap note needs one line of text — nothing written.",
    gap_note_multiline: "A gap note is one line; children hold detail — nothing written.",
    gap_note_too_long: "A gap note is at most 200 characters — nothing written.",
    gap_note_no_gap: "There is no unnoted gap to choose — nothing written.",
    gap_note_unasked: "Bob offered no gap here — nothing written.",
    no_daily_note: "No daily note for that day — nothing written.",
    pin_invalid: "That pin is not a clock time from 0000 to 2359 — nothing written.",
  };
  if (code && messages[code]) return messages[code];
  if (typeof fallback === "string" && fallback.trim()) return fallback.trim();
  return "The note could not be saved — nothing written.";
}

function gapNoteSpawnArgs(dateText, pin, text, dryRun) {
  const args = ["gaps", "note", "-D", dateText, "-a", pin, "-f", "json"];
  if (dryRun === true) args.push("-d");
  args.push("--", text);
  return args;
}

function gapNoteDecodeNoteReport(stdout, stderr) {
  let body;
  try {
    body = JSON.parse(String(stdout == null ? "" : stdout));
  } catch (_error) {
    return { ok: false, code: "bad-json", message: "bob gaps note returned output that is not JSON.", detail: gapNoteFirstLine(stderr) };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, code: "bad-shape", message: "bob gaps note returned an unexpected JSON shape.", detail: gapNoteFirstLine(stderr) };
  }
  if (body.schema_version !== 1) {
    return { ok: false, code: "schema-mismatch", message: `bob gaps note returned schema ${String(body.schema_version)}; this plugin reads schema 1.`, detail: gapNoteFirstLine(stderr) };
  }
  if (body.ok === true) {
    return {
      ok: true,
      report: body,
      note: body.note && typeof body.note === "object" ? body.note : null,
      replaced: body.replaced === true,
      cleared: body.cleared === true,
      dryRun: body.dry_run === true,
    };
  }
  const inner = body.error && typeof body.error === "object" ? body.error : {};
  return {
    ok: false,
    code: typeof inner.code === "string" && inner.code ? inner.code : "bad-shape",
    message: typeof inner.message === "string" && inner.message ? inner.message : "bob gaps note refused the note.",
    hint: typeof inner.hint === "string" ? inner.hint : "",
    detail: gapNoteFirstLine(stderr),
  };
}

function gapNoteFirstLine(stderr) {
  try {
    const text = String(stderr === undefined ? "" : stderr);
    const line = text.split("\n").map((part) => part.trim()).find(Boolean);
    return line || "";
  } catch (_error) {
    return "";
  }
}

function gapNoteIsUnsupportedResult(result) {
  try {
    const haystack = `${result && result.message || ""}\n${result && result.detail || ""}`;
    return /unrecognized subcommand|unknown (?:subcommand|command).*gaps|no such command.*gaps|unexpected argument[^\n]*gaps/i.test(haystack);
  } catch (_error) {
    return false;
  }
}

function gapNoteMiniRibbonText(offer) {
  if (!offer || typeof offer !== "object") return "";
  const before = offer.before && offer.before.name ? offer.before.name : "···";
  const after = offer.after && offer.after.name ? offer.after.name : null;
  const tail = after ? ` ${after}${offer.after.running === true || offer.open === true ? " · now" : ""}` : (offer.open === true ? " · now" : "");
  return `${before} ▆▆━━━━ ◦ ━━━━▆▆${tail}`;
}

const gapNoteCardCopy = Object.freeze({
  skipNotice: "Skipped — nothing written.",
  saveNotice: (receipt) => (receipt ? gapNoteReceiptText(receipt) : "◦ Noted."),
  fillCopied: (fill) => `Copied ${fill} — paste it on the gap instead.`,
});

// Canonical daily-note date from a vault path: only an exact `YYYYMMDD`
// stem counts, so `_poms`/`_done` sidecars never claim the key.
function gapNoteDateFromDailyPath(path) {
  try {
    const raw = String(path || "");
    const stem = raw.split("/").pop().replace(/\.md$/i, "");
    const match = /^(\d{4})(\d{2})(\d{2})$/.exec(stem);
    if (!match) return null;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const check = new Date(year, month - 1, day);
    if (check.getFullYear() !== year || check.getMonth() + 1 !== month || check.getDate() !== day) return null;
    return `${match[1]}-${match[2]}-${match[3]}`;
  } catch (_error) {
    return null;
  }
}

// Sync pre-check for Ctrl+Enter/Alt+G gap-row routing: the cursor sits on a
// column-0 `- **…**` row of a canonical daily note. Bob's list report makes
// the authoritative call; anything else falls through to the caller.
function gapNoteRowClaimPrecheck(editor, view) {
  try {
    const path = view && view.file && typeof view.file.path === "string" ? view.file.path : null;
    const date = gapNoteDateFromDailyPath(path);
    if (!date) return null;
    if (!editor || typeof editor.getCursor !== "function" || typeof editor.getValue !== "function") return null;
    const cursor = editor.getCursor();
    if (!cursor || !Number.isInteger(cursor.line) || cursor.line < 0) return null;
    // Prefer the single cursor line: Ctrl+Enter runs this on every
    // keypress, so never copy the whole buffer to find one row.
    let row = null;
    if (typeof editor.getLine === "function") {
      try {
        row = editor.getLine(cursor.line);
      } catch (_error) {
        row = null;
      }
    }
    if (typeof row !== "string") {
      if (typeof editor.getValue !== "function") return null;
      const lines = String(editor.getValue() || "").split("\n");
      row = lines[cursor.line];
    }
    if (typeof row !== "string" || !/^- \*\*.+\*\*/.test(row)) return null;
    return { date, line: cursor.line + 1 };
  } catch (_error) {
    return null;
  }
}

function gapNoteListDecodeReport(stdout, stderr) {
  let body;
  try {
    body = JSON.parse(String(stdout == null ? "" : stdout));
  } catch (_error) {
    return { ok: false, code: "bad-json", message: "bob gaps list returned output that is not JSON.", detail: gapNoteFirstLine(stderr) };
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, code: "bad-shape", message: "bob gaps list returned an unexpected JSON shape.", detail: gapNoteFirstLine(stderr) };
  }
  if (body.schema_version !== 1) {
    return { ok: false, code: "schema-mismatch", message: `bob gaps list returned schema ${String(body.schema_version)}; this plugin reads schema 1.`, detail: gapNoteFirstLine(stderr) };
  }
  if (body.ok !== true) {
    const inner = body.error && typeof body.error === "object" ? body.error : {};
    return {
      ok: false,
      code: typeof inner.code === "string" && inner.code ? inner.code : "refused",
      message: typeof inner.message === "string" && inner.message ? inner.message : "bob gaps list refused the day — nothing claimed.",
      detail: gapNoteFirstLine(stderr),
    };
  }
  if (!Array.isArray(body.gaps)) {
    return { ok: false, code: "bad-shape", message: "bob gaps list returned no gap rows.", detail: gapNoteFirstLine(stderr) };
  }
  return { ok: true, report: body };
}

// Join a pin to one `bob gaps list` entry: interval match, or an exact
// `notes[].at` / `empty.at` hit for the open tail and other edge pins.
// Prefill is only the authored note whose `at` equals this pin.
function gapNoteMatchReportPin(report, pin) {
  try {
    const pinMinutes = gapNotesParsePin(pin);
    if (pinMinutes === null) return null;
    if (!report || typeof report !== "object") return null;
    const gaps = Array.isArray(report.gaps) ? report.gaps : [];
    let found = null;
    for (const gap of gaps) {
      if (!gap || typeof gap !== "object") continue;
      const start = gapNotesParsePin(gap.start);
      const end = gapNotesParsePin(gap.end);
      let holds = start !== null && end !== null && start <= pinMinutes && pinMinutes < end;
      if (!holds) {
        const notes = Array.isArray(gap.notes) ? gap.notes : [];
        for (const note of notes) {
          if (note && gapNotesParsePin(note.at) === pinMinutes) {
            holds = true;
            break;
          }
        }
      }
      if (!holds && gap.empty && typeof gap.empty === "object" && gapNotesParsePin(gap.empty.at) === pinMinutes) {
        holds = true;
      }
      if (!holds) continue;
      found = gap;
      break;
    }
    if (!found) return null;
    let text = "";
    const notes = Array.isArray(found.notes) ? found.notes : [];
    for (const note of notes) {
      if (note && gapNotesParsePin(note.at) === pinMinutes) {
        text = typeof note.text === "string" ? note.text.trim() : "";
        break;
      }
    }
    return { gap: gapNoteGapContext(report, found), text };
  } catch (_error) {
    return null;
  }
}

// Neighbour sessions around a gap entry, shaped like an offer's before/after
// beads so the card's mini-ribbon renders unchanged.
function gapNoteGapContext(report, gap) {
  if (!gap || typeof gap !== "object") return null;
  const start = typeof gap.start === "string" ? gap.start.trim() : "";
  const end = typeof gap.end === "string" ? gap.end.trim() : "";
  const display = typeof gap.display === "string" ? gap.display.trim() : "";
  const minutes = Number(gap.minutes);
  if (!start || !end || !display || !Number.isFinite(minutes) || minutes <= 0) return null;
  const context = { start, end, display, minutes, open: gap.open === true };
  try {
    const segments = report && Array.isArray(report.day_span && report.day_span.segments) ? report.day_span.segments : [];
    const before = segments.filter((segment) => segment && segment.kind === "session" && segment.end === start).pop() || null;
    const after = segments.find((segment) => segment && segment.kind === "session" && segment.start === end) || null;
    if (before && typeof before.name === "string" && before.name) {
      context.before = { name: before.name, start: before.start, end: before.end, clock: before.clock, hue: before.hue };
    }
    if (after && typeof after.name === "string" && after.name) {
      context.after = {
        name: after.name,
        start: after.start,
        end: after.end,
        clock: after.clock,
        hue: after.hue,
        ...(gap.open === true ? { running: true } : {}),
      };
    }
  } catch (_error) {}
  return context;
}

// Classify a 1-based cursor line against a decoded list report. Notes and
// needs-note bullets resolve to a card request; stale, covered, and outside
// rows resolve to a Notice; anything else is not a gap row.
function gapNoteClaimMatchReport(report, line) {
  const oneBased = Number(line);
  if (!report || typeof report !== "object" || !Number.isInteger(oneBased) || oneBased < 1) return null;
  const gaps = Array.isArray(report.gaps) ? report.gaps : [];
  for (const gap of gaps) {
    if (!gap || typeof gap !== "object") continue;
    const notes = Array.isArray(gap.notes) ? gap.notes : [];
    for (const note of notes) {
      if (note && note.line === oneBased) {
        const pin = typeof note.at === "string" ? gapNotesParsePin(note.at) : null;
        if (pin === null) continue;
        return { kind: "note", pin: gapNotesFormatHhmm(pin), text: typeof note.text === "string" ? note.text : "", gap: gapNoteGapContext(report, gap) };
      }
    }
    if (gap.empty && typeof gap.empty === "object" && gap.empty.line === oneBased) {
      const pin = typeof gap.empty.at === "string" ? gapNotesParsePin(gap.empty.at) : null;
      if (pin === null) continue;
      return { kind: "empty", pin: gapNotesFormatHhmm(pin), text: "", gap: gapNoteGapContext(report, gap) };
    }
  }
  const stale = Array.isArray(report.stale_empty) ? report.stale_empty : [];
  for (const bullet of stale) {
    if (bullet && bullet.line === oneBased) {
      return { kind: "stale", reason: typeof bullet.reason === "string" && bullet.reason ? bullet.reason : "stale", pin: typeof bullet.at === "string" ? bullet.at : null };
    }
  }
  const covered = Array.isArray(report.covered) ? report.covered : [];
  for (const row of covered) {
    if (row && row.line === oneBased) return { kind: "covered", pin: typeof row.at === "string" ? row.at : null };
  }
  const outside = Array.isArray(report.outside) ? report.outside : [];
  for (const row of outside) {
    if (row && row.line === oneBased) return { kind: "outside", pin: typeof row.at === "string" ? row.at : null };
  }
  return null;
}
