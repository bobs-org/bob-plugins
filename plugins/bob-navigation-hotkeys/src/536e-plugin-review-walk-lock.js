// The review walk's lock (`docs/freshness.md` §6): while it is held, walk and
// answer keys are swallowed, so one answer never starts two landings.
//
// Two things hold it:
//
// - A timed lock. A gesture takes 3 s, because it can wait on a card that is
//   never answered. The settle window after an answer takes 350 ms.
// - A landing token. Moving to the next note can take longer than any fixed
//   wait, so the walk stays busy until the landing finishes, whatever the clock
//   says. A landing that never finishes gives up after 10 s.
//
// A landing that gave up shows its answer once, right then. When it comes back
// late it opens no note, records no landing, and shows nothing.

const REVIEW_GESTURE_LOCK_MS = 3000;
const REVIEW_ADVANCE_SETTLE_MS = 350;
const REVIEW_PRE_EXIT_SETTLE_MS = 1500;
const REVIEW_LANDING_LIMIT_MS = 10000;
const REVIEW_JUMP_FAILED_NOTICE = "Could not jump to task";

class BobNavigationHotkeysReviewWalkLockMixin {
  // True while an answer is in flight, landing, or settling. An expired lock
  // reads free. The lock only exists during a review answer, so daytime use
  // never sees it.
  reviewWalkBusy() {
    try {
      if (this.isReviewSuccessorWalkHeld()) {
        return true;
      }
      if (this.isReviewWalkLandingLive(this.reviewWalkLandingToken)) {
        return true;
      }
      const until = this.reviewWalkLock;
      if (until === null || until === undefined) {
        return false;
      }
      if (this.reviewAdvanceNow() >= until) {
        this.reviewWalkLock = null;
        this.reviewWalkLockKind = null;
        return false;
      }
      return true;
    } catch (error) {
      return false;
    }
  }

  takeReviewWalkLock(ms, kind) {
    try {
      const duration = Math.max(
        0,
        Math.floor(numericOrDefault(ms, REVIEW_GESTURE_LOCK_MS)),
      );
      this.reviewWalkLock = this.reviewAdvanceNow() + duration;
      this.reviewWalkLockKind = typeof kind === "string" && kind ? kind : "gesture";
    } catch (error) {
      this.reviewWalkLock = null;
      this.reviewWalkLockKind = null;
    }
  }

  // End the timed lock: start the settle window when the gesture wrote,
  // otherwise free the lock immediately. `settleMs` overrides the usual
  // 350 ms window (the PRE-exit crossing uses 1500 ms).
  settleReviewWalkLock(wrote, settleMs) {
    try {
      if (wrote === true) {
        const duration =
          settleMs === undefined || settleMs === null
            ? REVIEW_ADVANCE_SETTLE_MS
            : Math.max(
                0,
                Math.floor(
                  numericOrDefault(settleMs, REVIEW_ADVANCE_SETTLE_MS),
                ),
              );
        this.takeReviewWalkLock(duration, "settle");
      } else {
        this.reviewWalkLock = null;
        this.reviewWalkLockKind = null;
      }
    } catch (error) {
      this.reviewWalkLock = null;
      this.reviewWalkLockKind = null;
    }
  }

  // Start a landing and return its token. `answered` is the toast text for the
  // answer that led here. The landing sets `landed` once the walk has moved,
  // and `settled` to the promise that the cursor is in place. A newer landing
  // replaces an older one, which gives up. `timing` is the landing timer's
  // start, when the caller took it at the answer's write.
  beginReviewWalkLanding(answered, timing) {
    this.giveUpReviewWalkLanding(this.reviewWalkLandingToken);
    const token = {
      answered: String(answered || ""),
      until: this.reviewAdvanceNow() + REVIEW_LANDING_LIMIT_MS,
      landed: false,
      settled: null,
      timing: timing || this.startReviewTiming(true),
      timer: null,
    };
    token.timer = setTimeout(
      () => this.giveUpReviewWalkLanding(token),
      REVIEW_LANDING_LIMIT_MS,
    );
    this.reviewWalkLandingToken = token;
    return token;
  }

  isReviewWalkLandingLive(token) {
    if (!token || token !== this.reviewWalkLandingToken) {
      return false;
    }
    if (this.reviewAdvanceNow() < token.until) {
      return true;
    }
    this.giveUpReviewWalkLanding(token);
    return false;
  }

  // End a live landing. False means it had already given up, so the walk may
  // belong to a later key and the caller must not touch the lock.
  finishReviewWalkLanding(token) {
    if (!this.isReviewWalkLandingLive(token)) {
      return false;
    }
    this.dropReviewWalkLanding();
    return true;
  }

  giveUpReviewWalkLanding(token) {
    if (!token || token !== this.reviewWalkLandingToken) {
      return;
    }
    this.dropReviewWalkLanding();
    const message = this.composeReviewAdvanceNotice(
      token.answered,
      token.landed ? "" : REVIEW_JUMP_FAILED_NOTICE,
    );
    if (message) {
      new Notice(message);
    }
  }

  // Also the unload path: whatever is still landing stops without a word.
  dropReviewWalkLanding() {
    const token = this.reviewWalkLandingToken;
    this.reviewWalkLandingToken = null;
    if (token) {
      clearTimeout(token.timer);
    }
  }
}
