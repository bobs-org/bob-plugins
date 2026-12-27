// Today-link confirmation for navigation gestures (bob-cli
// `docs/freshness.md` §2a). Pulling a task into Today by hand confirms it for
// the day and keeps its keep count, so these writes go through ledger-tools'
// uncounted `keepLine`, never the count-clearing stamper.

// The uncounted keep, or undefined when ledger-tools is absent or predates
// `keepLine`. Callers then leave the task unstamped.
function freshnessUncountedKeepLine(plugin) {
  try {
    const api = plugin && typeof plugin.getFreshnessApi === "function"
      ? plugin.getFreshnessApi()
      : null;
    if (!api || typeof api.keepLine !== "function") return undefined;
    return (line, dateText) =>
      String(api.keepLine(line, dateText, { counted: false }) ?? line);
  } catch (_error) {
    return undefined;
  }
}

// Whether a move takes links out of history: from a closed entry of today's
// daily note into an open one. Moves between open Pomodoros, splits, renames,
// and other days' notes change nothing about Today.
function pomodoroMoveRevivesTodayLinks(plugin, session, row) {
  const source = session && session.sourceEntry;
  const intoOpen = Boolean(row) &&
    (row.kind === "new" || (row.kind === "existing" && Boolean(row.entry) && row.entry.open === true));
  if (!intoOpen || !source || source.open !== false) return false;
  const today = normalizeVaultRelativePath(plugin.currentSnoozeDailyPath());
  return Boolean(today) && normalizeVaultRelativePath(session.sourcePath) === today;
}

// The tasks a move out of history confirms, with the line edit that does it;
// null when the move confirms nothing. Only dedicated, unstruck links count,
// and only Ready, Next and In Progress targets outside daily notes, where
// Event Tasks close by the clock.
async function pomodoroMoveTodayConfirmation(plugin, session, row) {
  if (!pomodoroMoveRevivesTodayLinks(plugin, session, row)) return null;
  const keepLine = freshnessUncountedKeepLine(plugin);
  const dateText = plugin.getFreshnessDateText();
  if (!keepLine || !dateText) return null;
  const records = [];
  const noteContents = new Map();
  for (const { link } of collectPomodoroBulletMoveTaskLinks(session, (found) => !found.struck)) {
    const record = await resolvePomodoroBulletMoveLink(plugin, session, link, noteContents);
    if (
      record && !canonicalRecoveryDailyDate(record.path) &&
      isActiveObsidianTaskNavigationLine(record.rawLine)
    ) {
      records.push(Object.freeze({ ...record, blockId: link.blockId }));
    }
  }
  return records.length > 0
    ? Object.freeze({ records, apply: (line) => applyFreshStampLine(line, keepLine, dateText) })
    : null;
}

// What to add to a move's notice when some linked note did not take its write.
function pomodoroMoveIncompleteNotice(groups) {
  return groups.some((group) => group.typed)
    ? " · task type update incomplete; check the type mismatch mark"
    : " · a linked task could not be confirmed for today";
}
