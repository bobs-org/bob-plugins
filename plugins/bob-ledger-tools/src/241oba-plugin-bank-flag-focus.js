// Focus snapshots for the Bank Flag Card. A repaint replaces every control, so
// the card remembers the focused one by its `data-flag-*` identity and finds
// its successor afterwards.

const BANK_FLAG_FOCUS_ATTRS = [
  "data-flag-title-input",
  "data-flag-note-input",
  "data-flag-picker-input",
  "data-flag-picker-route",
  "data-flag-home",
  "data-flag-home-other",
  "data-flag-tab",
  "data-flag-existing-target",
  "data-flag-submit",
  "data-flag-remove",
  "data-flag-open-existing",
  "data-flag-drop-overlap",
];

// `where` is `inside`, `outside` (another panel owns focus), or `none` (focus
// fell to the body, as it does when the focused control is removed).
function bankFlagCaptureFocus(content) {
  try {
    const doc = content && content.ownerDocument;
    const active = doc ? doc.activeElement : null;
    if (!active || active === doc.body) return { where: "none" };
    if (!content.contains(active)) return { where: "outside" };
    const attr = BANK_FLAG_FOCUS_ATTRS.find((name) => active.getAttribute(name) !== null) || null;
    const snapshot = { where: "inside", attr, value: attr ? active.getAttribute(attr) : null, selection: null };
    if (Number.isInteger(active.selectionStart) && Number.isInteger(active.selectionEnd)) {
      snapshot.selection = [active.selectionStart, active.selectionEnd, active.selectionDirection || "none"];
    }
    return snapshot;
  } catch (_) {
    return { where: "none" };
  }
}

// False means the caller should focus the card's primary field instead.
function bankFlagRestoreFocus(content, snapshot) {
  if (!snapshot || snapshot.where === "none") return false;
  if (snapshot.where === "outside") return true;
  if (!snapshot.attr) return false;
  try {
    // Row keys hold raw note text, so compare values instead of building a selector.
    const node = Array.from(content.querySelectorAll(`[${snapshot.attr}]`))
      .find((entry) => entry.getAttribute(snapshot.attr) === snapshot.value);
    if (!node || node.disabled === true) return false;
    node.focus();
    if (snapshot.selection && typeof node.setSelectionRange === "function") {
      node.setSelectionRange(...snapshot.selection);
    }
    return true;
  } catch (_) {
    return false;
  }
}
