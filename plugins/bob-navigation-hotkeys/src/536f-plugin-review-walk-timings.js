// Landing timer (nav api v4 `reviewWalk.timings()`): how long each review
// landing took, from the key to the answer, the open note, and the paint.
//
// It keeps the last 50 landings in memory only. Nothing is written to disk, a
// reload clears it, and it holds no note names or text. Every method swallows
// its own errors, so timing can never affect a landing.
const REVIEW_TIMING_LIMIT = 50;
// A window that is hidden or minimized gets no frames until it is shown again.
// A paint later than this says nothing about the landing, so it stays unknown.
const REVIEW_TIMING_PAINT_LIMIT_MS = 5000;
const REVIEW_TIMING_MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);

class BobNavigationHotkeysReviewTimingsMixin {
  reviewTimingNow() {
    return performance.now();
  }

  // The clock starts at the last key or click, not at the command it runs, so
  // time spent waiting for a busy window counts too.
  registerReviewTimingInputListeners() {
    const onInput = (event) => this.noteReviewTimingInput(event);
    const listen = (win) => {
      try {
        for (const type of ["keydown", "pointerdown"]) {
          this.registerDomEvent(win, type, onInput, { capture: true, passive: true });
        }
      } catch (_error) {
        // Without the listener, the clock starts when the gesture does.
      }
    };
    try {
      listen(window);
      this.registerEvent(
        this.app.workspace.on("window-open", (_workspaceWindow, win) => listen(win)),
      );
    } catch (_error) {
      // Best effort: pop-out windows are not timed from the key.
    }
  }

  noteReviewTimingInput(event) {
    try {
      if (event.repeat === true || REVIEW_TIMING_MODIFIER_KEYS.has(event.key)) {
        return;
      }
      const now = this.reviewTimingNow();
      // A pop-out window's timestamps count from its own start.
      const stamp = event.view === window ? Number(event.timeStamp) : 0;
      this.reviewTimingInputAt = stamp > 0 && stamp <= now ? stamp : now;
    } catch (_error) {
      // Timing is best effort.
    }
  }

  // Start timing a landing: when its answer is written, or, with
  // `answered: false`, when a walk key moves without an answer.
  startReviewTiming(answered) {
    try {
      const now = this.reviewTimingNow();
      const inputAt = this.reviewTimingInputAt;
      return {
        keyAt: Number.isFinite(inputAt) && inputAt <= now ? inputAt : now,
        answerAt: answered ? now : null,
      };
    } catch (_error) {
      return null;
    }
  }

  // Record a landing that just opened its row, then its paint two frames after
  // the cursor settles.
  recordReviewTiming(timing, landed) {
    try {
      const { keyAt, answerAt } = timing;
      const openAt = this.reviewTimingNow();
      const sinceKey = (at) => Math.round(at - keyAt);
      let openTabs = 0;
      this.app.workspace.iterateRootLeaves(() => {
        openTabs += 1;
      });
      const row = {
        at: new Date().toTimeString().slice(0, 8),
        noteChanged: landed.openedNote === true,
        openTabs,
        answerMs: answerAt === null ? null : sinceKey(answerAt),
        openMs: sinceKey(openAt),
        paintMs: null,
      };
      this.reviewTimings = [...(this.reviewTimings || []), row].slice(-REVIEW_TIMING_LIMIT);
      const notePaint = () => {
        try {
          const paintAt = this.reviewTimingNow();
          if (paintAt - openAt <= REVIEW_TIMING_PAINT_LIMIT_MS) {
            row.paintMs = sinceKey(paintAt);
          }
        } catch (_error) {
          // The paint stays unknown.
        }
      };
      Promise.resolve(landed.settled)
        .then(() => deferToNextFrame(() => deferToNextFrame(notePaint)))
        .catch(() => {});
    } catch (_error) {
      // Timing is best effort.
    }
  }

  // Oldest first. `answerMs` is null when the walk moved without an answer;
  // `paintMs` is null until the paint, and stays null in a hidden window.
  reviewWalkTimings() {
    return Object.freeze(
      (this.reviewTimings || []).map((row) => Object.freeze({ ...row })),
    );
  }
}
