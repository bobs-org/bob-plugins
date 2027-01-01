// The capacity chip for a percent tally (`kind: "percent"`) in the daily numbers
// band: the average as the capture panel's gauge, and one line for its details,
// such as how many agents queued. Bob sends the displayed percent, the fill, and
// the color step for every day, period, and bar. Nothing here divides, rounds, or
// reads a raw value, because Stats sends 6600 and a period 66 for the same 66%.

function numbersBandIsPercent(entry) {
  return Boolean(entry) && entry.kind === "percent";
}

// What bob displays. A count may fall back to its own value; a percent may not.
function numbersBandDisplay(source, percent) {
  const value = numbersBandValue(source);
  if (value === null) return "–";
  return numbersBandText(source.display) || (percent ? "–" : String(value));
}

function numbersBandFill(source) {
  const gauge = source && source.gauge;
  const fill = gauge && typeof gauge === "object" ? gauge.fill : null;
  return typeof fill === "number" && Number.isFinite(fill) ? Math.min(1, Math.max(0, fill)) : null;
}

// `step` is 0 (red) to 9 (blue), `full`, or `none` for a dashed chip.
function numbersBandChip(source, word) {
  const fill = numbersBandValue(source) === null ? null : numbersBandFill(source);
  const raw = fill === null ? null : source.gauge.step;
  const known = raw === "full" || (Number.isInteger(raw) && raw >= 0 && raw <= 9);
  return {
    word,
    display: numbersBandDisplay(source, true),
    step: known ? String(raw) : "none",
    fill: known ? fill : null,
  };
}

// The details in bob's order. Bob leaves out an average with nothing to divide
// by, and sends null, shown as a dash, for a value it could not collect.
function numbersBandDetail(source) {
  const raw = source && Array.isArray(source.detail) ? source.detail : [];
  return raw
    .filter((entry) => entry && typeof entry === "object" && numbersBandText(entry.label))
    .map((entry) => ({
      id: numbersBandText(entry.id),
      label: numbersBandText(entry.label),
      display: numbersBandDisplay(entry, false),
      partial: entry.quality === "partial",
      blank: numbersBandValue(entry) === null,
    }));
}

function numbersBandDetailLine(detail) {
  if (!detail.length) return "";
  return detail.map((entry) => entry.display + " " + entry.label).join(" · ")
    + (detail.some((entry) => entry.partial) ? " (some days missing)" : "");
}

function numbersBandDetailSpoken(detail) {
  return detail.map((entry) => {
    const label = entry.label.replace(/\bavg\b/gi, "average");
    return entry.blank ? label + " not collected" : entry.display + " " + label;
  });
}

// The Yesterday line's chip, with the first detail before it as in the capture
// panel. A blank says why there instead.
function numbersBandYesterdayChip(row) {
  const blank = row.value === null;
  const gap = blank ? numbersBandDayGap(row.number, row.point) : null;
  const detail = blank ? [] : numbersBandDetail(row.point);
  const display = numbersBandDisplay(row.point, true);
  return {
    id: row.number.id,
    display,
    blank,
    chip: numbersBandChip(row.point, /^capacity$/i.test(row.label) ? "cap" : row.label),
    note: gap ? (gap.tone === "warning" ? "⚠ " : "") + gap.text
      : detail.length ? detail[0].display + " " + detail[0].label : "",
    spoken: [
      row.label + " " + (gap ? gap.text : "average " + display),
      ...numbersBandDetailSpoken(detail),
    ].join(", "),
  };
}

function numbersBandChipFace(doc, chip, layer) {
  const face = statsEl(doc, "span", {
    class: "bob-numbers-chip-face",
    "data-layer": layer,
    "aria-hidden": layer === "fill" ? "true" : null,
  });
  dayStripAppend(face, statsEl(doc, "span", { class: "bob-numbers-chip-word" }, chip.word));
  dayStripAppend(face, statsEl(doc, "span", { class: "bob-numbers-chip-value" }, chip.display));
  return face;
}

// The text is painted twice, on the track and on the fill, and the fill's copy is
// cut off at its edge, so a digit there changes color partway through.
function numbersBandRenderChip(doc, chip) {
  const node = statsEl(doc, "span", { class: "bob-numbers-chip", "data-step": chip.step });
  dayStripAppend(node, numbersBandChipFace(doc, chip, "track"));
  if (chip.fill === null) return node;
  const fill = numbersBandChipFace(doc, chip, "fill");
  if (fill && fill.style) {
    const rest = Math.round((1 - chip.fill) * 10000) / 100 + "%";
    fill.style.clipPath = "inset(0 " + rest + " 0 0)";
  }
  dayStripAppend(node, fill);
  return node;
}

function numbersBandRenderDetail(doc, node, detail) {
  detail.forEach((entry, index) => {
    const part = statsEl(doc, "span", { class: "bob-numbers-note-part", "data-number": entry.id });
    dayStripAppend(part, statsEl(doc, "span", { class: "bob-numbers-note-value" }, entry.display));
    dayStripAppend(part, statsEl(doc, "span", {}, " " + entry.label + (index < detail.length - 1 ? " ·" : "")));
    dayStripAppend(node, part);
  });
  return node;
}

function numbersBandRenderLineChip(doc, item) {
  const node = statsEl(doc, "span", {
    class: "bob-numbers-line-chip",
    "data-number": item.id,
    "data-state": item.blank ? "missing" : "ok",
  });
  if (item.note) dayStripAppend(node, statsEl(doc, "span", { class: "bob-numbers-line-note" }, item.note));
  dayStripAppend(node, numbersBandRenderChip(doc, item.chip));
  return node;
}
