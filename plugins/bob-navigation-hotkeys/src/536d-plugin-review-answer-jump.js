// Where a review answer left its task (`docs/freshness.md` §6). A settle can
// move the answered task while the cursor stays on its old physical line, and
// the writer records that as one `task → stay cursor` jump. The walk landing
// that follows must start at the task, not at the unrelated row now under the
// cursor, or the first `<C-o>` misses it. Nothing here throws.
class BobNavigationHotkeysReviewAnswerJumpMixin {
  // Called by `recordJump` after a successful record only. The gesture
  // sequence ties the jump to one answer, so an earlier jump is never reused.
  noteReviewAnswerJump(from, to) {
    try {
      const origin = normalizeVimJumpLocation(from);
      const stay = normalizeVimJumpLocation(to);
      this.reviewAnswerJump =
        origin && stay
          ? Object.freeze({
              seq: Math.floor(numericOrDefault(this.reviewGestureSeq, 0)),
              from: Object.freeze(origin),
              to: Object.freeze(stay),
            })
          : null;
    } catch (error) {
      this.reviewAnswerJump = null;
    }
  }

  // The settled task's location for answer `seq`, carrying the stay cursor as
  // `stay`, or null when this answer moved nothing or the cursor has left the
  // stay line since. `answered` is the row's pre-write `{ path, line }`; the
  // landing uses it to drop the walk entry that now points at a stale line.
  reviewAnswerJumpOrigin(seq, answered = null) {
    try {
      const noted = this.reviewAnswerJump;
      if (!noted || !Number.isInteger(seq) || noted.seq !== seq) {
        return null;
      }
      const live = this.getReviewWalkOriginCursor();
      if (!live || live.path !== noted.to.path || live.line !== noted.to.line) {
        return null;
      }
      return { ...noted.from, stay: noted.to, answered };
    } catch (error) {
      return null;
    }
  }

  // Jump origin for an advance landing: the settled task, else the live
  // cursor. `answer` is `{ seq, path, line }`; callers without one keep the
  // live cursor.
  reviewAnswerLandingOrigin(answer) {
    return (
      (answer && this.reviewAnswerJumpOrigin(answer.seq, answer)) ||
      this.getReviewWalkOriginCursor()
    );
  }
}
