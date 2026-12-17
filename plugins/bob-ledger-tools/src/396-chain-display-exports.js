// Chain-display test helpers. Sibling fragment so the central
// `350-exports.js` replacement (which rebuilds `helpers`) does not wipe
// these names: this file loads after it. Never throws.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      RELATION_CHAIN_LABELS,
      relationIsChainLabel,
      relationChainCanonicalLabel,
      relationChainReferenceIso,
      relationChainShortDate,
      relationChainCoerceIso,
      relationChainCloseMinute,
      relationChainLatestNote,
      relationChainChipText,
      taskDrawerOwnerIsRecurring,
      taskDrawerIsTraveling,
      blockMarkRecurrenceHeader,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
