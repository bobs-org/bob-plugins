// Task Card Type-stage expansion exports for unit and stage-UI tests.
// Sibling fragment so src/700-exports.js stays under the 1000-line cap.
try {
  if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      taskCardThemeStripLeadingHash,
      taskCardThemeEffectiveQuery,
      createTaskCardThemeExpansionState,
      taskCardThemeAccEntry,
      rankTaskCardThemeItems,
      taskCardThemeLivePrintableKey,
      taskCardThemeVisibleKeySet,
      taskCardThemeArmedRecord,
      taskCardThemeExpansionLiveKey,
      taskCardThemeExpansionPeel,
      taskCardThemeExpansionOnInput,
      taskCardThemeExpansionRevalidate,
      appendHighlightedWithAccelerator,
      taskCardTypeInspectLiveLink,
      taskCardTypeBatchConsequence,
      taskCardThemeRowAriaLabel,
      taskCardThemeArmedFooterHints,
      taskCardThemeDefaultFooterHints,
      setTaskCardThemeStageClass,
      BulletPropertyPickerTaskCardThemeExpansionMixin,
    });
  }
} catch (_error) {}
