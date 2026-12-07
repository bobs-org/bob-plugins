// Gap section paint entry points for the `## Gaps` section paint
// (`obsidian_section`). Kept in its own fragment so the generated
// 393-exports registry stays within its 1000-line budget. Runtime behavior
// is unchanged: these names join the same `helpers` object every other
// fragment extends.
try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    Object.assign(module.exports.helpers, {
      gapSectionFormatMinutes,
      gapSectionColonPin,
      gapSectionCompactPin,
      gapSectionDecodeNotes,
      gapSectionLocateEmpty,
      gapSectionLocateNote,
      gapSectionOutsideLabel,
      gapSectionRowPaint,
      gapSectionGhosts,
      gapSectionPaintModel,
      gapSectionParseText,
      gapSectionParseForDoc,
      gapSectionStructuralLine,
      gapSectionMemoCountersSnapshot,
      gapSectionMemoCountersReset,
      buildGapSectionPillElement,
      buildGapSectionHeadingChipElement,
      buildGapSectionPinElement,
      buildGapSectionGhostElement,
      BobLedgerToolsGapSectionPaintMixin,
      BobLedgerToolsGapSectionPaintReadingMixin,
      BobLedgerToolsGapSectionFreshnessMixin,
    });
  }
} catch (_) {}
