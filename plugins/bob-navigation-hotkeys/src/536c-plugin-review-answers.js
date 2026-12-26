// Review-walk answer publication (nav api v3 `reviewWalk.answers()`).
// Additive, read-only, never-throwing. Returns frozen
// `{ day, inFlight, refs: [{ key, text, at }] }`, omitting refs with no
// text. `inFlight` is true while the gesture lock is held or the walk is
// landing, false during the settle window. Day rollover yields the current day with no refs.
class BobNavigationHotkeysReviewAnswersMixin {
  reviewWalkInFlight() {
    try {
      if (this.isReviewWalkLandingLive(this.reviewWalkLandingToken)) return true;
      if (this.reviewWalkLockKind !== "gesture") return false;
      return this.reviewWalkBusy();
    } catch (error) {
      return false;
    }
  }

  reviewWalkAnswers() {
    try {
      let currentDay = "";
      try {
        currentDay = typeof this.laneReleaseDateText === "function" ? String(this.laneReleaseDateText({}) || "") : "";
      } catch (error) {
        currentDay = "";
      }
      const stored = this.reviewAnsweredKeys;
      const storedDay = stored && typeof stored.day === "string" ? stored.day : "";
      const day = currentDay || storedDay;
      let inFlight = false;
      try {
        inFlight = this.reviewWalkInFlight();
      } catch (error) {
        inFlight = false;
      }
      const refs = [];
      try {
        if (stored && storedDay && (!currentDay || storedDay === currentDay)) {
          const keys = stored.keys instanceof Set ? Array.from(stored.keys) : [];
          const texts = stored.texts instanceof Map ? stored.texts : null;
          const times = stored.at instanceof Map ? stored.at : null;
          for (const key of keys) {
            if (typeof key !== "string" || !key) continue;
            let text = "";
            try {
              const recorded = texts ? texts.get(key) : undefined;
              text = typeof recorded === "string" ? recorded : "";
            } catch (error) {
              text = "";
            }
            if (!text) continue;
            let at = null;
            try {
              const recordedAt = times ? times.get(key) : undefined;
              at = Number.isFinite(Number(recordedAt)) ? Number(recordedAt) : null;
            } catch (error) {
              at = null;
            }
            refs.push(Object.freeze({ key, text, at }));
          }
        }
      } catch (error) {}
      return Object.freeze({ day, inFlight, refs: Object.freeze(refs) });
    } catch (error) {
      return Object.freeze({ day: "", inFlight: false, refs: Object.freeze([]) });
    }
  }
}
