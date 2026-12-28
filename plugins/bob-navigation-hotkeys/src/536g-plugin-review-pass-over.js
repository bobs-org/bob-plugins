// Pass over reports that are about to close (`docs/freshness.md` §6 in
// bob-cli). Task Status Cycler lands the walk before it asks bob to finish the
// tasks waiting on the one just closed. A linked report in REF could then
// close under the cursor, and a second Ctrl+Enter would reopen it. So a Done
// answer picks another landing when it can.
//
// Ledger Tools only guesses which reports will close. A passed row stays due,
// counted and out of the journal, and `[s` or the wrap still reaches it.

// The task a Done answer finished, as `{ path, blockId }` from its pre-write
// queue row; null for any other answer or a row without a block ID.
function reviewFinishedTask(entry, outcome, todayText) {
  if (!entry || reviewJournalOutcome(outcome, todayText) !== "done") return null;
  const blockId = navReviewEntryBlockId(entry);
  return blockId ? { path: entry.path, blockId } : null;
}

class BobNavigationHotkeysReviewPassOverMixin {
  // Keys of the REF rows that will likely close with `finished`. Empty when
  // Ledger Tools is missing, older, or cannot tell.
  reviewClosingKeys(queue, finished) {
    try {
      const closeAfter = this.app.plugins.plugins["bob-ledger-tools"].api.closeAfter;
      return new Set(
        matchReviewIdentityRefs(queue, closeAfter.closing([finished]))
          .filter(({ entry }) => reviewEntryMachineTier(entry) === "ref")
          .map(({ key }) => key),
      );
    } catch (error) {
      return new Set();
    }
  }

  // Where an answer lands: the next entry after the anchor. Only a step into
  // REF asks for hints, and a hint never leads onto a checklist row.
  planReviewAdvance(queue, options, finished) {
    const step = { ...options, direction: 1, cursor: null };
    const plan = planReviewJump(queue, step);
    if (!finished || plan.kind !== "jump" || reviewEntryMachineTier(plan.entry) !== "ref") {
      return plan;
    }
    const passOver = this.reviewClosingKeys(queue, finished);
    const isPassed = (entry) => passOver.has(reviewQueueEntryKey(entry));
    if (!isPassed(plan.entry)) return plan;
    const other = planReviewJump(queue, { ...step, passOver });
    return other.kind !== "jump" ||
      isPassed(other.entry) ||
      reviewIsChecklistTier(reviewEntryMachineTier(other.entry))
      ? plan
      : other;
  }
}
