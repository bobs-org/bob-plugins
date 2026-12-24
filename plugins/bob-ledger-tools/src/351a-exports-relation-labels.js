// Relation-label sentences, standing, and closest label, exported for tests.
try {
  if (module.exports && module.exports.helpers) {
    Object.assign(module.exports.helpers, {
      relationLabelDescription,
      relationLabelStanding,
      relationLabelClosest,
      relationLabelPillHover,
      buildRelationLabelPill,
      RELATION_LABEL_PILL_PRUNE_MIN,
    });
  }
} catch (error) {
  // Test exports are best-effort.
}
