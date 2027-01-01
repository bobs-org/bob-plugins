// Shared measurement for the daily numbers band in the Day and period strip
// previews. The band has its own height budgets, so a strip without numbers
// keeps the budgets it always had.
const NUMBERS_BAND_FRAME_HEIGHT = 24;
const NUMBERS_BAND_ROW_HEIGHT = 68;
// A gap, a start date, and an end date can wrap onto more lines in a narrow pane.
const NUMBERS_BAND_NOTE_LINE_HEIGHT = 13;
const NUMBERS_YESTERDAY_HEIGHT = 52;
const NUMBERS_YESTERDAY_FOLDED_HEIGHT = 98;

// Runs in the page: one record per painted band, keyed by its preview case.
function measureNumbersBands() {
  const parse = (value) => {
    const text = String(value || "");
    const srgb = /color\(\s*srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(text);
    if (srgb) return srgb.slice(1, 4).map((part) => Number(part) * 255);
    const rgb = /rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(text);
    return rgb ? rgb.slice(1, 4).map(Number) : null;
  };
  const luminance = (rgb) => rgb
    .map((part) => part / 255)
    .map((part) => part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4)
    .reduce((sum, part, index) => sum + part * [0.2126, 0.7152, 0.0722][index], 0);
  const contrast = (a, b) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return Math.round(((high + 0.05) / (low + 0.05)) * 100) / 100;
  };
  return Array.from(document.querySelectorAll(".bob-numbers-band")).map((band) => {
    const box = band.getBoundingClientRect();
    const style = getComputedStyle(band);
    const card = band.closest(".preview-case");
    const strip = band.parentElement;
    const items = Array.from(band.querySelectorAll(".bob-numbers-item"));
    const background = parse(style.backgroundColor);
    const inks = Array.from(band.querySelectorAll(".bob-numbers-label, .bob-numbers-note, .bob-numbers-line-word, .bob-numbers-item[data-state='ok'] .bob-numbers-value"));
    const noteLines = items.map((item) => {
      const note = item.querySelector(".bob-numbers-note");
      const line = parseFloat(getComputedStyle(note).lineHeight) || 1;
      return Math.max(1, Math.round(note.getBoundingClientRect().height / line));
    });
    let spill = 0;
    for (const node of band.querySelectorAll("*")) {
      const inner = node.getBoundingClientRect();
      if (inner.width > 0) spill = Math.max(spill, box.left - inner.left, inner.right - box.right, box.top - inner.top, inner.bottom - box.bottom);
    }
    for (const item of items) {
      const outer = item.getBoundingClientRect();
      for (const node of item.querySelectorAll(".bob-numbers-value, .bob-numbers-bars, .bob-numbers-note-part")) {
        spill = Math.max(spill, node.getBoundingClientRect().right - outer.right);
      }
    }
    const values = Array.from(band.querySelectorAll(".bob-numbers-value"));
    const fact = strip.querySelector(".bob-day-strip-value, .bob-period-strip-value");
    const facts = strip.querySelector(".bob-day-strip-facts, .bob-period-strip-facts");
    const next = band.nextElementSibling;
    return {
      state: card ? card.getAttribute("data-case") || card.id.replace(/^case-/, "") : "",
      variant: band.getAttribute("data-variant"),
      width: Math.round(strip.getBoundingClientRect().width),
      height: Math.round((box.height + parseFloat(style.marginTop) + parseFloat(style.marginBottom)) * 10) / 10,
      rows: new Set(items.map((item) => Math.round(item.getBoundingClientRect().top))).size,
      noteLines: Math.max(1, ...noteLines),
      clippedBars: Array.from(band.querySelectorAll(".bob-numbers-bars")).filter((bars) => bars.scrollWidth > bars.clientWidth + 0.5).length,
      spill: Math.round(spill * 10) / 10,
      overlap: facts.getBoundingClientRect().bottom > box.top + 0.5 || Boolean(next && next.getBoundingClientRect().top < box.bottom - 0.5),
      minContrast: background ? Math.min(...inks.map((node) => contrast(parse(getComputedStyle(node).color), background))) : null,
      digitRatio: values.length && fact ? parseFloat(getComputedStyle(values[0]).fontSize) / parseFloat(getComputedStyle(fact).fontSize) : null,
    };
  });
}

function numbersBandBudget(band) {
  if (band.variant === "yesterday") return band.width >= 476 ? NUMBERS_YESTERDAY_HEIGHT : NUMBERS_YESTERDAY_FOLDED_HEIGHT;
  return NUMBERS_BAND_FRAME_HEIGHT + band.rows * (NUMBERS_BAND_ROW_HEIGHT + (band.noteLines - 1) * NUMBERS_BAND_NOTE_LINE_HEIGHT);
}

function checkNumbersBand(band, options = {}) {
  const failures = [];
  const budget = numbersBandBudget(band);
  if (band.height > budget + 0.5) failures.push(`numbers band is ${band.height}px over its ${budget}px budget`);
  if (band.spill > 0.5) failures.push(`numbers band content spills by ${band.spill}px`);
  if (band.clippedBars) failures.push(`${band.clippedBars} numbers lose bars at the edge`);
  if (band.overlap) failures.push("numbers band overlaps its neighbours");
  if (!options.forcedColors && band.minContrast !== null && band.minContrast < 4.5) failures.push(`numbers band text contrast is ${band.minContrast}:1`);
  if (band.digitRatio !== null && band.digitRatio <= 1.2) failures.push(`numbers are only ${band.digitRatio}x the facts' digits`);
  if (band.variant === "band" && band.width < 476 && band.rows < 2) failures.push("a narrow band does not fold");
  return failures;
}

module.exports = { measureNumbersBands, checkNumbersBand };
