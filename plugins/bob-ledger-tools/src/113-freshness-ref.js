// --- Task freshness: REF review group --------------------------------------
// Owned by bob-cli `docs/freshness.md` §4; twin of `freshness/reading.rs`. Due
// reading tasks that GMAIL and REVIEW left alone walk together between REVIEW
// and PENDING. The group only regroups: `baseTier` keeps the group that each
// row's answers follow. No vault, no DOM.

const FRESHNESS_READING_TAG = "#ref";
const FRESHNESS_READING_BLOCK_ID = "ref";
// The Tasks plugin's own tag shape: after a space or at the start of the line,
// up to the first character that no tag holds.
const FRESHNESS_TAG_RE = /(?:^|\s)(#[^ !@#$%^&*(),.?":{}|<>]+)/g;

function freshnessHasReadingTag(tags) {
  return tags.some((tag) => typeof tag === "string" && tag.trim().toLowerCase() === FRESHNESS_READING_TAG);
}

// A reading task carries the whole tag `#ref`, in any case and outside inline
// code, or its block ID is exactly `^ref`. Narrower than
// `pomodoroThemeIsReadingTask`: a `^ref-…` ID alone names ordinary work too.
function freshnessIsReading(row) {
  if (row.blockId === FRESHNESS_READING_BLOCK_ID) return true;
  if (!Array.isArray(row.tags) || !freshnessHasReadingTag(row.tags)) return false;
  // Tasks reads tags inside inline code, so the code goes first.
  const outsideCode = taskInstantsMaskInlineCode(row.rawLine).trim();
  return freshnessHasReadingTag([...outsideCode.matchAll(FRESHNESS_TAG_RE)].map((match) => match[1]));
}

// The overlay over a whole snapshot, after GMAIL's and REVIEW's. Returns
// `evaluated` itself when no row moves, and never writes to it: the per-note
// cache owns those objects.
function freshnessApplyRefOverlays(rows, evaluated) {
  let moved = null;
  rows.forEach((row, index) => {
    const base = evaluated[index];
    if (!row || !base || !freshnessCanRegroup(base.tier) || !freshnessIsReading(row)) return;
    moved = moved || evaluated.slice();
    moved[index] = { ...base, tier: "ref", baseTier: base.tier };
  });
  return moved || evaluated;
}

// Order inside REF: by base group in walk order, then by that group's own
// order.
function freshnessCompareRef(left, right) {
  return (
    FRESHNESS_TIER_ORDER[left.baseTier] - FRESHNESS_TIER_ORDER[right.baseTier] ||
    freshnessCompareWithinTier(left.baseTier, left, right)
  );
}

// Why a REF row is due: `new`, `in WIP · confirmed yesterday`, `rotten 2d ·
// every 7d`. After the lead come the base group's own words; TICKLER's and
// ROTTEN's already lead with the reason.
function freshnessRefDetail(entry, options) {
  const base = freshnessReviewAnswerTier(entry);
  if (base === "ref") return "";
  const lead = { new: "new", pending: "in WIP", next: "in NEXT" }[base];
  return freshnessFooterJoin([lead, freshnessReviewEntryView({ ...entry, tier: base }, options).detail]);
}
