// Task instant writer exports for tests (bob-cli-y6). Sibling fragment so
// the main exports file stays small; the nav twin exports the same names.
if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    taskInstantMinute,
    taskInstantMinuteFromStamp,
    taskInstantPlace,
    taskInstantPlacer,
    taskInstantWitness,
    taskInstantsApiOf,
  });
}
