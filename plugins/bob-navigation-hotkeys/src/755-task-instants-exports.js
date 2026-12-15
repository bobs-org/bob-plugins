// Task instant writer exports for tests (bob-cli-y6). New fragment so
// `700-exports.js` stays under its line cap; the cycler exports the same
// twin names.
if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    taskInstantMinute,
    taskInstantMinuteFromStamp,
    taskInstantPlace,
    taskInstantPlacer,
    taskInstantWitness,
    taskInstantsApiOf,
    navTaskInstantClock,
    navTaskInstantPlacer,
  });
}
