// Idea note helpers for tests.
if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    IdeaNotePaths,
    collectPairUsedIds,
    ideaNoteFacts,
    ideaNoteFactsOfFrontmatter,
    ideaNoteHome,
    ideaNoteIdClash,
    ideaNoteIsMentioned,
    ideaNoteNamedBy,
    ideaNoteOwnerOf,
    ideaNoteOwnersAmong,
    ideaNotePartner,
    ideaNoteReservedIds,
    loadIdeaNotePartners,
    setIdeaNoteApp,
  });
}
