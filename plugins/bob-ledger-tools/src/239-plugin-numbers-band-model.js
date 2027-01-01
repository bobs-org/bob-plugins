// Pure model for the daily numbers band (`stats.numbers`) under the six facts
// on Day and period strips, and the Yesterday line on today's note. Bob owns
// every value, total, gap, and comparison; this file selects them and chooses
// words. A blank is never shown as zero. Returns null, and the strip looks as
// it did before numbers existed, when bob sends no `numbers` list.
const NUMBERS_BAND_LIMIT = 6;
const NUMBERS_BAND_DAY_BARS = 7;

function numbersBandText(value) {
  return typeof value === "string" ? value.trim() : "";
}

function numbersBandValue(entry) {
  const value = entry && entry.value;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function numbersBandEntries(report) {
  const raw = report && Array.isArray(report.numbers) ? report.numbers : [];
  return raw
    .filter((entry) => entry && typeof entry === "object" && numbersBandText(entry.id))
    .slice(0, NUMBERS_BAND_LIMIT);
}

// `ok`, `zero`, `pending` (its night has not run), `missing` (a gap), or
// `none` (future, or before tracking began).
function numbersBandBlankState(entry) {
  if (!entry || typeof entry !== "object") return "none";
  if (entry.pending === true) return "pending";
  return entry.quality === "not_tracked" ? "none" : "missing";
}

// Counts share one scale, the tallest bar. A percent tally has a fixed scale of 0
// to 100%, which is bob's own `gauge.fill`.
function numbersBandBars(entries, currentId, percent) {
  const rows = entries.map((entry) => {
    const value = numbersBandValue(entry.source);
    const state = value === null ? numbersBandBlankState(entry.source) : value > 0 ? "ok" : "zero";
    return { id: entry.id, value, state, fill: percent ? numbersBandFill(entry.source) || 0 : null };
  });
  const tallest = rows.reduce((most, row) => Math.max(most, row.value || 0), 0);
  return rows.map((row) => ({
    id: row.id,
    state: row.state,
    height: row.state !== "ok" ? 0 : percent ? row.fill : tallest > 0 ? row.value / tallest : 0,
    current: Boolean(currentId) && row.id === currentId,
  }));
}

// `Sep 28`, with the year only when it is not the report's own.
function numbersBandShortDate(day, today) {
  const words = dayStripDateWords(day);
  if (!words) return numbersBandText(day);
  const sameYear = !numbersBandText(today) || String(today).slice(0, 4) === String(words.year);
  return words.monthShort + " " + words.dayNumber + (sameYear ? "" : ", " + words.year);
}

function numbersBandNote(tone, text) {
  return { tone, text };
}

// The gap words for one blank day. Only a number bob collects warns: a number
// typed by hand, or a day without a note, is a plain blank.
function numbersBandDayGap(number, point) {
  if (point && point.pending === true) return numbersBandNote("quiet", "not collected yet");
  const reason = numbersBandText(point && point.reason);
  if (reason === "no daily note") return numbersBandNote("quiet", reason);
  if (number.collected === false) return numbersBandNote("quiet", "not entered");
  return numbersBandNote("warning", "not collected");
}

function numbersBandMetric(report, id) {
  const metrics = report && Array.isArray(report.metrics) ? report.metrics : [];
  return metrics.find((metric) => metric && metric.id === id) || null;
}

function numbersBandPoint(points, day) {
  return points.find((point) => point && point.date === day) || null;
}

// A day's numbers with its metric and point. Numbers bob was not tracking yet
// on that day are left out, as in bob's own briefs.
function numbersBandDayRows(report, day) {
  const rows = [];
  for (const number of numbersBandEntries(report)) {
    const metric = numbersBandMetric(report, number.id);
    if (!metric) continue;
    const points = dayStripMetricPoints(metric, report);
    const point = numbersBandPoint(points, day);
    if (!point || point.quality === "not_tracked") continue;
    rows.push({
      number,
      metric,
      points,
      point,
      label: numbersBandText(number.label) || numbersBandText(metric.label) || number.id,
      value: numbersBandValue(point),
    });
  }
  return rows;
}

function numbersBandDayItem(row, day, dateWords) {
  const percent = numbersBandIsPercent(row.number);
  const blank = row.value === null;
  const gap = blank ? numbersBandDayGap(row.number, row.point) : null;
  const ref = blank ? dayStripBlankRef() : dayStripRef("count", row.point);
  const display = numbersBandDisplay(row.point, percent);
  const detail = percent && !blank ? numbersBandDetail(row.point) : [];
  const window = [];
  for (let back = NUMBERS_BAND_DAY_BARS - 1; back >= 0; back -= 1) {
    const id = dayStripShiftDay(day, -back);
    window.push({ id, source: numbersBandPoint(row.points, id) });
  }
  return {
    id: row.number.id,
    label: row.label,
    display,
    state: blank ? numbersBandBlankState(row.point) : "ok",
    notes: gap ? [gap] : [],
    ref,
    ...(percent ? { chip: numbersBandChip(row.point, "avg"), detail } : {}),
    bars: numbersBandBars(window, day, percent),
    ariaLabel: [
      row.label + " " + (gap ? gap.text : (percent ? "average " : "") + display),
      dateWords.full,
      ref.words,
      ...numbersBandDetailSpoken(detail),
    ].filter(Boolean).join(", "),
    tooltip: [
      numbersBandText(row.metric.definition),
      dateWords.short + ": " + (gap ? gap.text : display + (percent ? " average" : "")),
      ref.detail,
      numbersBandDetailLine(detail),
      ...dayStripWarningsFor(null, day, row.point),
    ].filter(Boolean).join("\n"),
  };
}

// Words for the Yesterday line: `84 commits`, `21 opened`. A first word that
// two or more labels share ("Beads opened", "Beads closed") is dropped. An
// acronym keeps its capitals.
function numbersBandLineWords(labels) {
  const split = labels.map((label) => String(label || "").trim().split(/\s+/));
  const counts = new Map();
  for (const words of split) {
    if (words.length < 2) continue;
    const key = words[0].toLowerCase();
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return split.map((words) => {
    const shared = words.length > 1 && counts.get(words[0].toLowerCase()) > 1;
    const kept = shared ? words.slice(1) : words.slice();
    if (/^[A-Z][a-z]*$/.test(kept[0])) kept[0] = kept[0].toLowerCase();
    return kept.join(" ");
  });
}

function numbersBandYesterday(report, today) {
  const day = dayStripShiftDay(today, -1);
  const dateWords = dayStripDateWords(day);
  if (!dateWords) return null;
  const rows = numbersBandDayRows(report, day);
  if (!rows.length) return null;
  const words = numbersBandLineWords(rows.map((row) => numbersBandIsPercent(row.number) ? "" : row.label));
  const items = rows.map((row, index) => {
    if (numbersBandIsPercent(row.number)) return numbersBandYesterdayChip(row);
    const blank = row.value === null;
    return {
      id: row.number.id,
      display: numbersBandDisplay(row.point, false),
      word: words[index],
      blank,
      spoken: row.label + " " + (blank ? numbersBandDayGap(row.number, row.point).text : numbersBandDisplay(row.point, false)),
    };
  });
  const spoken = items.map((item) => item.spoken);
  return {
    variant: "yesterday",
    day,
    label: "Yesterday · " + dateWords.weekdayShort,
    items,
    ariaLabel: "Yesterday, " + dateWords.full + ": " + spoken.join(", ") + ". Open that note.",
    tooltip: ["Open " + dateWords.short, ...spoken].join("\n"),
  };
}

// The band for a finished day, the Yesterday line for today, or null for a
// future day and for a report without numbers. Never throws.
function numbersBandDayModel(report, day, localToday) {
  try {
    const dateWords = dayStripDateWords(day);
    if (!dateWords || !numbersBandEntries(report).length) return null;
    const today = numbersBandText(localToday) || numbersBandText(report.today);
    if (today && day > today) return null;
    if (day === today) return numbersBandYesterday(report, day);
    const items = numbersBandDayRows(report, day).map((row) => numbersBandDayItem(row, day, dateWords));
    return items.length ? { variant: "band", kind: "day", items } : null;
  } catch (error) {
    return null;
  }
}

// The quiet line under a period total: any gap first, then where tracking
// began, then the last day an open period includes.
function numbersBandPeriodNotes(entry, blank, kind, today) {
  if (blank) {
    return [entry.pending === true
      ? numbersBandNote("quiet", "not collected yet")
      : numbersBandNote("warning", "not collected")];
  }
  const notes = [];
  const coverage = entry.coverage && typeof entry.coverage === "object" ? entry.coverage : {};
  if (Number.isInteger(coverage.have) && Number.isInteger(coverage.want) && coverage.have < coverage.want) {
    notes.push(numbersBandNote("gap", coverage.have + " of " + coverage.want + " days"));
  }
  if (dayStripDateParts(entry.since)) {
    notes.push(numbersBandNote("quiet", "since " + numbersBandShortDate(entry.since, today)));
  }
  const through = dayStripDateWords(entry.through);
  if (through) {
    notes.push(numbersBandNote("quiet", "through " + (kind === "week" ? through.weekdayShort : numbersBandShortDate(entry.through, today))));
  }
  return notes;
}

function numbersBandPeriodItem(entry, kind, title, today) {
  const percent = numbersBandIsPercent(entry);
  const label = numbersBandText(entry.label) || entry.id;
  const value = numbersBandValue(entry);
  const blank = value === null;
  const display = numbersBandDisplay(entry, percent);
  const detail = percent && !blank ? numbersBandDetail(entry) : [];
  const notes = numbersBandPeriodNotes(entry, blank, kind, today);
  const ref = blank ? periodStripBlankTypical() : periodStripTypical(entry);
  const noteText = notes.map((note) => note.text);
  const bars = (Array.isArray(entry.bars) ? entry.bars : []).filter((bar) => bar && typeof bar === "object");
  return {
    id: entry.id,
    label,
    display,
    state: blank ? numbersBandBlankState(entry) : "ok",
    notes,
    // One quiet line per number: a note takes the place of the comparison,
    // which stays in the tooltip and the spoken label.
    ref: notes.length ? periodStripBlankTypical() : ref,
    bars: numbersBandBars(bars.map((bar) => ({ id: numbersBandText(bar.id), source: bar })), "", percent),
    ...(percent ? { chip: numbersBandChip(entry, "avg"), detail } : {}),
    ariaLabel: [
      blank ? label + " " + noteText[0] : label + " " + (percent ? "average " : "") + display,
      title,
      ...(blank ? [] : noteText),
      ref.words,
      ...numbersBandDetailSpoken(detail),
    ].filter(Boolean).join(", "),
    tooltip: [
      title + ": " + [blank ? "" : display + (percent ? " average" : ""), ...noteText].filter(Boolean).join(" · "),
      ref.detail,
      numbersBandDetailLine(detail),
      ...bars.map((bar) => numbersBandText(bar.caption) + " " + (numbersBandText(bar.display) || "–")),
    ].filter(Boolean).join("\n"),
  };
}

// The band for a week, quarter, year, or all time, or null. Never throws.
function numbersBandPeriodModel(report, kind) {
  try {
    const entries = numbersBandEntries(report).filter((entry) =>
      numbersBandValue(entry) !== null || entry.quality !== "not_tracked");
    if (!entries.length) return null;
    const period = report.period && typeof report.period === "object" ? report.period : {};
    if (period.state === "future") return null;
    const title = numbersBandText(period.title) || numbersBandText(period.id) || "This period";
    return {
      variant: "band",
      kind,
      items: entries.map((entry) => numbersBandPeriodItem(entry, kind, title, numbersBandText(report.today))),
    };
  } catch (error) {
    return null;
  }
}
