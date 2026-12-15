// Task birth and close minutes (bob-cli-y6): the cycler's reach into the
// bob-ledger-tools `taskInstants` resolver and its one gesture clock. New
// mixin so `190-plugin-targets.js` stays under the fragment cap.
class TaskStatusCyclerTaskInstantsMixin {
  // `api.taskInstants` (namespace v1) from bob-ledger-tools, or null when
  // the plugin, the namespace, or a member is missing; gestures then write
  // their dates alone, exactly as before companions existed.
  getTaskInstantsApi() {
    return taskInstantsApiOf(this.app);
  }

  // One clock sample for a gesture that may write a companion: the local
  // date and the local `YYYY-MM-DDTHH:MM` of the same instant. Overridable
  // so tests inject a fixed instant, like `getTaskLogStamp()`.
  getWitnessClock() {
    const now = new Date();
    return { date: formatLocalDate(now), minute: taskInstantMinute(now) };
  }

  // The witnessed birth minute for a `created` date this gesture writes:
  // the clock's minute when it falls on `createdDate`, else null.
  getWitnessedCreatedMinute(createdDate) {
    const clock = typeof this.getWitnessClock === "function" ? this.getWitnessClock() : null;
    return taskInstantWitness(clock ? clock.minute : null, createdDate);
  }
}
