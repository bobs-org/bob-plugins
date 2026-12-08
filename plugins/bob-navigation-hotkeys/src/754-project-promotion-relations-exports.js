try {
  if (typeof module !== "undefined" && module.exports && typeof module.exports === "function") {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      splitProjectPromotionManagedLinks,
      rebaseProjectPromotionManagedLinkLines,
      insertProjectManagedLinkLines,
      dropProjectPromotionGeneratedMirrorLines,
      findProjectPromotionSourceSubtree,
      projectPromotionSourceBlockMatches,
      removeProjectPromotionSourceTask,
      splitProjectPromotionBacklinkRewrites,
      applyProjectPromotionSourceLinkRewrites,
      applyProjectPromotionSourceWrite,
    });
  }
} catch (_error) {}
