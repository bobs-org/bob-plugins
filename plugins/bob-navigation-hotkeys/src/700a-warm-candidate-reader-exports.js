// Exports that keep src/700-exports.js under the 1000-line cap: the warm
// candidate reader and the task headline landing.
Object.assign(module.exports.helpers, {
  WARM_CANDIDATE_PARALLEL_LIMIT,
  WARM_CANDIDATE_TWIN_VERSION,
  warmCandidateNormalizePath,
  warmCandidateYield,
  createWarmCandidateReader,
});

Object.assign(module.exports.helpers, {
  holdTaskHeadlineAtTop,
  landEditorOnLine,
  measureTaskHeadlineFit,
  pruneTaskHeadlines,
});
