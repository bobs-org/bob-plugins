// `]]` / `[[` repeat the last bracket-walk family command used in this vault.
// `]}` / `[{` repeat that family's uppercase jump (`]S` / `[S` review groups,
// `]T` / `[T` today Pomodoros, `]W` / `[W` lanes, `]A` / `[A` agent groups,
// `]N` / `[N` link groups, `]B` / `[B` bank days).
const BRACKET_REPEAT_STORAGE_KEY = "bob-navigation-hotkeys-bracket-repeat";
const BRACKET_REPEAT_EMPTY_NOTICE =
  "Nothing to repeat yet — press ]s, ]t, ]w, ]a, ]n, or ]b first";

function normalizeBracketRepeatType(value) {
  return value === "s" || value === "t" || value === "w" || value === "a" || value === "n" || value === "b"
    ? value
    : null;
}

const BRACKET_REPEAT_PLANS = Object.freeze({
  s: Object.freeze({
    forward: Object.freeze({ method: "jumpToDueTask", args: Object.freeze([1]) }),
    backward: Object.freeze({ method: "jumpToDueTask", args: Object.freeze([-1]) }),
  }),
  t: Object.freeze({
    forward: Object.freeze({ method: "jumpToTodayTask", args: Object.freeze([1]) }),
    backward: Object.freeze({ method: "jumpToTodayTask", args: Object.freeze([-1]) }),
  }),
  w: Object.freeze({
    forward: Object.freeze({ method: "jumpToLaneTask", args: Object.freeze([1]) }),
    backward: Object.freeze({ method: "jumpToLaneTask", args: Object.freeze([-1]) }),
  }),
  a: Object.freeze({
    forward: Object.freeze({ method: "jumpToAgentTask", args: Object.freeze([1]) }),
    backward: Object.freeze({ method: "jumpToAgentTask", args: Object.freeze([-1]) }),
  }),
  n: Object.freeze({
    forward: Object.freeze({ method: "openLabeledBodyLink", args: Object.freeze(["next", Object.freeze({ viaRepeat: true })]) }),
    backward: Object.freeze({ method: "openLabeledBodyLink", args: Object.freeze(["prev", Object.freeze({ viaRepeat: true })]) }),
  }),
  b: Object.freeze({
    forward: Object.freeze({ method: "jumpToBankRow", args: Object.freeze([1]) }),
    backward: Object.freeze({ method: "jumpToBankRow", args: Object.freeze([-1]) }),
  }),
});

const BRACKET_REPEAT_UPPERCASE_PLANS = Object.freeze({
  s: Object.freeze({
    forward: Object.freeze({
      method: "jumpToDueTask",
      args: Object.freeze([1, Object.freeze({ groupJump: true })]),
    }),
    backward: Object.freeze({
      method: "jumpToDueTask",
      args: Object.freeze([-1, Object.freeze({ groupJump: true })]),
    }),
  }),
  t: Object.freeze({
    forward: Object.freeze({
      method: "jumpToTodayTask",
      args: Object.freeze([1, Object.freeze({ groupJump: true })]),
    }),
    backward: Object.freeze({
      method: "jumpToTodayTask",
      args: Object.freeze([-1, Object.freeze({ groupJump: true })]),
    }),
  }),
  w: Object.freeze({
    forward: Object.freeze({
      method: "jumpToLaneTask",
      args: Object.freeze([1, Object.freeze({ laneJump: true })]),
    }),
    backward: Object.freeze({
      method: "jumpToLaneTask",
      args: Object.freeze([-1, Object.freeze({ laneJump: true })]),
    }),
  }),
  a: Object.freeze({
    forward: Object.freeze({
      method: "jumpToAgentTask",
      args: Object.freeze([1, Object.freeze({ groupJump: true })]),
    }),
    backward: Object.freeze({
      method: "jumpToAgentTask",
      args: Object.freeze([-1, Object.freeze({ groupJump: true })]),
    }),
  }),
  n: Object.freeze({
    forward: Object.freeze({ method: "openGroupLink", args: Object.freeze(["next", Object.freeze({ viaRepeat: true })]) }),
    backward: Object.freeze({ method: "openGroupLink", args: Object.freeze(["prev", Object.freeze({ viaRepeat: true })]) }),
  }),
  b: Object.freeze({
    forward: Object.freeze({
      method: "jumpToBankRow",
      args: Object.freeze([1, Object.freeze({ dayJump: true })]),
    }),
    backward: Object.freeze({
      method: "jumpToBankRow",
      args: Object.freeze([-1, Object.freeze({ dayJump: true })]),
    }),
  }),
});

function planBracketRepeat(type, direction, options = {}) {
  const normalized = normalizeBracketRepeatType(type);
  if (normalized === null) {
    return null;
  }
  if (options && options.uppercase === true) {
    const entry = BRACKET_REPEAT_UPPERCASE_PLANS[normalized];
    if (entry === null || entry === undefined) {
      return null;
    }
    return entry[direction < 0 ? "backward" : "forward"];
  }
  return BRACKET_REPEAT_PLANS[normalized][direction < 0 ? "backward" : "forward"];
}

class BobNavigationHotkeysBracketRepeatMixin {
  rememberBracketRepeatType(type) {
    const normalized = normalizeBracketRepeatType(type);
    if (normalized === null) {
      return null;
    }
    if (this.bracketRepeatType !== normalized) {
      this.bracketRepeatType = normalized;
      try {
        if (this.app && typeof this.app.saveLocalStorage === "function") {
          this.app.saveLocalStorage(BRACKET_REPEAT_STORAGE_KEY, normalized);
        }
      } catch (error) {
        // Local storage is device-local convenience; memory remains authoritative.
      }
      try {
        if (typeof this.refreshBracketModeIndicator === "function") {
          this.refreshBracketModeIndicator();
        }
      } catch (error) {
        // The indicator never breaks the walk.
      }
      try {
        if (typeof fireWalkModeDoorbell === "function") {
          fireWalkModeDoorbell(this);
        }
      } catch (error) {
        // The doorbell never breaks the walk.
      }
    }
    return normalized;
  }

  readBracketRepeatType() {
    if (this.bracketRepeatType !== undefined) {
      return normalizeBracketRepeatType(this.bracketRepeatType);
    }
    let stored = null;
    try {
      if (this.app && typeof this.app.loadLocalStorage === "function") {
        stored = this.app.loadLocalStorage(BRACKET_REPEAT_STORAGE_KEY);
      }
    } catch (error) {
      // Fall back to in-memory state without surfacing storage errors.
    }
    this.bracketRepeatType = normalizeBracketRepeatType(stored);
    return this.bracketRepeatType;
  }

  repeatBracketWalk(direction, options = {}) {
    const uppercase = Boolean(options && options.uppercase === true);
    const type = this.readBracketRepeatType();
    const plan = planBracketRepeat(
      type,
      direction,
      uppercase ? { uppercase: true } : {},
    );
    if (!plan) {
      new Notice(BRACKET_REPEAT_EMPTY_NOTICE);
      try {
        if (typeof this.flashBracketModeIndicator === "function") {
          this.flashBracketModeIndicator("empty");
        }
      } catch (error) {
        // The indicator never breaks the walk.
      }
      return false;
    }
    const args = plan.args.map((arg) =>
      arg !== null &&
      typeof arg === "object" &&
      Array.isArray(arg) === false
        ? { ...arg }
        : arg,
    );
    const result = this[plan.method](...args);
    try {
      if (typeof this.flashBracketModeIndicator === "function") {
        this.flashBracketModeIndicator(direction < 0 ? "backward" : "forward");
      }
    } catch (error) {
      // The indicator never breaks the walk.
    }
    return result;
  }
}
