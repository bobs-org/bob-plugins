// Task birth and close minutes (bob-cli-y6): Navigation Hotkeys' reach into
// the bob-ledger-tools `taskInstants` resolver and its one gesture clock.
// Mirrors the cycler's `TaskStatusCyclerTaskInstantsMixin`.
class BobNavigationHotkeysTaskInstantsMixin {
  // `api.taskInstants` (namespace v1) from bob-ledger-tools, or null when
  // the plugin, the namespace, or a member is missing; gestures then write
  // their dates alone, exactly as before companions existed.
  getTaskInstantsApi() {
    return taskInstantsApiOf(this.app);
  }

  // One clock sample for a gesture that may write a companion: the local
  // `created` date and the local `YYYY-MM-DDTHH:MM` of the same instant.
  // Overridable so tests inject a fixed instant.
  getWitnessClock() {
    const now = new Date();
    return { date: formatProjectTaskCreatedDate(now), minute: taskInstantMinute(now) };
  }
}

// A nav gesture's clock: `{date, minute, api}` from the plugin's
// `getWitnessClock()` and resolver, or today's date-only clock when the
// host object predates them.
function navTaskInstantClock(plugin) {
  const clock =
    plugin && typeof plugin.getWitnessClock === "function" ? plugin.getWitnessClock() : null;
  const date = clock && clock.date ? clock.date : formatProjectTaskCreatedDate(new Date());
  return {
    date,
    minute: clock ? taskInstantWitness(clock.minute, date) : null,
    api: plugin && typeof plugin.getTaskInstantsApi === "function" ? plugin.getTaskInstantsApi() : null,
  };
}

// The close twin's `placeInstant` for a nav gesture: the resolver's placer,
// or null (the close stays date-only) when ledger-tools or the host's
// accessor is missing. The cancel batch takes it as `details.placeInstant`.
function navTaskInstantPlacer(plugin) {
  return taskInstantPlacer(
    plugin && typeof plugin.getTaskInstantsApi === "function" ? plugin.getTaskInstantsApi() : null,
  );
}
