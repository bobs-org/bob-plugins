// Pure bracket-selector view helpers. Kept out of the painter fragment so
// the growing family-specific attention model does not crowd the DOM code.
function bracketModeAttentionMap(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  if (Object.prototype.hasOwnProperty.call(value, "tier") || Object.prototype.hasOwnProperty.call(value, "label")) {
    return { s: value };
  }
  return value;
}

// A mark's count as drawn: "" without one, 1-99 as is, then "99+".
function bracketModeCountText(mark) {
  const count = mark && Number.isSafeInteger(mark.count) && mark.count > 0 ? mark.count : 0;
  return count > 99 ? "99+" : count ? String(count) : "";
}

function bracketModeViewKey(view) {
  const segments = view && Array.isArray(view.segments) ? view.segments : [];
  const attention = segments
    .filter((segment) => segment && (segment.attention === true || segment.attentionInk === true || segment.countText))
    .map((segment) => `${segment.type}:${segment.attentionInk === true ? "ink" : "dot"}:${segment.countText || ""}:${segment.attentionTier || ""}:${segment.attentionLabel || ""}`)
    .join("\u0001");
  return `${view && view.mode || "none"}\0${attention}`;
}

function buildBracketModeView(type, attention = {}) {
  let normalized = null;
  try {
    normalized = typeof normalizeBracketRepeatType === "function"
      ? normalizeBracketRepeatType(type)
      : BRACKET_MODE_FAMILIES.some((family) => family.type === type) ? type : null;
  } catch (error) {
    normalized = null;
  }
  const attentionByType = bracketModeAttentionMap(attention);
  const family = BRACKET_MODE_FAMILIES.find((item) => item.type === normalized) || null;
  const emptyNotice = typeof BRACKET_REPEAT_EMPTY_NOTICE === "string"
    ? BRACKET_REPEAT_EMPTY_NOTICE
    : "Nothing to repeat yet — press ]s, ]t, ]w, ]a, ]n, or ]b first";
  const BRACKET_MODE_ATTENTION_DEFAULT_LABELS = Object.freeze({
    s: "Review rows are due",
    t: "Today is over its link limit",
    w: "Lanes are over limit",
    a: "Agents need you",
    b: "Bank rows are waiting",
  });
  const segments = BRACKET_MODE_FAMILIES.map((item) => {
    const raw = attentionByType[item.type];
    const present = Boolean(raw && typeof raw === "object");
    const selected = item.type === normalized;
    const countText = present ? bracketModeCountText(raw) : "";
    // The label keeps the exact number that "99+" hides.
    const label = present
      ? `${raw.label || BRACKET_MODE_ATTENTION_DEFAULT_LABELS[item.type] || ""}${countText === "99+" ? ` (${raw.count} in all)` : ""}`
      : "";
    return Object.freeze({
      type: item.type,
      letter: item.letter,
      name: item.name,
      active: item.type === normalized,
      ariaLabel: present ? `${item.segmentAria}. ${label}` : item.segmentAria,
      attention: present && !selected && !countText,
      attentionInk: present && selected,
      attentionTier: present ? String(raw.tier || "") : "",
      attentionLabel: label,
      countText,
    });
  });
  if (!family) {
    return Object.freeze({
      mode: "none",
      index: -1,
      digits: 0,
      digitsBefore: 0,
      ariaLabel: "Bracket repeat mode: not set",
      tooltip: `${emptyNotice}\n\n${BRACKET_MODE_NONE_HINT}`,
      segments: Object.freeze(segments),
    });
  }
  const index = BRACKET_MODE_FAMILIES.indexOf(family);
  return Object.freeze({
    mode: normalized,
    index,
    // How many count digits the selected letter shows, and how many the
    // letters before it show, so the thumb can match its button.
    digits: segments[index].countText.length,
    digitsBefore: segments.slice(0, index).reduce((sum, item) => sum + item.countText.length, 0),
    ariaLabel: `Bracket repeat mode: ${family.name}`,
    tooltip: `${family.tooltip}\n${family.upperTooltip}\n\n${BRACKET_MODE_ACTIVE_HINT}`,
    segments: Object.freeze(segments),
  });
}
