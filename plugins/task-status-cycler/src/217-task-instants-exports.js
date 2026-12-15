// Task instant writer exports for tests (bob-cli-y6). Sibling fragment so
// the main exports file stays small; the nav twin exports the same
// `taskInstant*` names. The Tasks-command follow-up (199f) is cycler-only.
if (typeof module !== "undefined" && module.exports && module.exports.helpers) {
  Object.assign(module.exports.helpers, {
    planTasksCommandInstantFollowUp,
    tasksCommandInstantSpan,
    taskInstantMinute,
    taskInstantMinuteFromStamp,
    taskInstantPlace,
    taskInstantPlacer,
    taskInstantWitness,
    taskInstantsApiOf,
  });
}
