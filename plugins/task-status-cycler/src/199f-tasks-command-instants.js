// --- Tasks-command closes: the closed occurrence's witnessed minute ---------
// Task birth and close minutes (bob-cli-y6, phase bob-cli-y6.11.1.3).
// Ctrl+Enter, status cycling, the project lifecycle fallback, Pomodoro
// reopen, and `completeTaskAtCursor` delegate the status write to an
// Obsidian Tasks set-status command in `applyTasksCommandAndMaybeStamp`.
// Tasks writes the date there (and may spawn the next recurrence), so Bob
// never sees the bytes before they land. Right after the command returns,
// one follow-up edit gives the one closed occurrence the gesture's
// `[closed_at::]` through the bob-ledger-tools `taskInstants` resolver, and
// a reopen strips it. The planner is pure; the mixin samples the clock
// once before the command and applies the planned edits after it.

const TASKS_COMMAND_INSTANT_KEY = "closed_at";
// The closed checkbox states a Tasks close command may leave, per request.
const TASKS_COMMAND_INSTANT_CLOSED = Object.freeze({
  x: Object.freeze(["x", "X"]),
  "-": Object.freeze(["-"]),
});
const TASKS_COMMAND_INSTANT_ANY_CLOSED = Object.freeze(["x", "X", "-"]);

// The checkbox symbol of a `#task` line, or null for anything else.
function tasksCommandInstantSymbol(text, line) {
  if (typeof text !== "string" || !lineMatchesTasksGlobalFilterText(text)) {
    return null;
  }
  const status = getTaskStatusForLine(text, line);
  return status && typeof status.symbol === "string" ? status.symbol : null;
}

// Plan the follow-up after a Tasks set-status command. Returns zero or more
// `{line, text}` whole-line replacements; any doubt plans nothing, so the
// Tasks bytes stand.
//   - Close (`x` or `-`): the candidates are `line` when `lineDelta` is 0,
//     `line` and `line + 1` when it is 1 (a spawned recurrence above or
//     below), and none otherwise (an `onCompletion` delete or anything
//     unexpected). Exactly one candidate must be a `#task` closed in the
//     requested state; it gets `closed_at` through `api.place`. Recurring is
//     fine here: the spawn already happened, so the closed occurrence is
//     final. A refused placement (Tasks wrote no close date, or the date
//     crossed midnight after the sample) keeps no earlier `closed_at`
//     either, like the close twin's re-close. A spawned open occurrence that
//     cloned a `closed_at` loses it.
//   - Any other status, `lineDelta` 0: a reopened `#task` drops `closed_at`.
function planTasksCommandInstantFollowUp({ nextSymbol, line, lineDelta, readLine, minute, api } = {}) {
  if (
    !api || typeof api.place !== "function" || typeof api.remove !== "function" ||
    typeof readLine !== "function" || !Number.isInteger(line) || line < 0
  ) {
    return [];
  }
  const read = (at) => {
    try {
      const text = readLine(at);
      return typeof text === "string" ? text : null;
    } catch (_error) {
      return null;
    }
  };
  const strip = (text) => {
    try {
      const next = api.remove(text, TASKS_COMMAND_INSTANT_KEY);
      return typeof next === "string" ? next : text;
    } catch (_error) {
      return text;
    }
  };
  const edits = [];
  const push = (at, before, after) => {
    if (typeof after === "string" && after !== before) {
      edits.push({ line: at, text: after });
    }
  };
  const requested = TASKS_COMMAND_INSTANT_CLOSED[nextSymbol];
  if (!requested) {
    if (lineDelta !== 0) return [];
    const text = read(line);
    if (tasksCommandInstantSymbol(text, line) !== nextSymbol) return [];
    push(line, text, strip(text));
    return edits;
  }
  const candidates = lineDelta === 0 ? [line] : lineDelta === 1 ? [line, line + 1] : [];
  const rows = candidates.map((at) => {
    const text = read(at);
    return { at, text, symbol: tasksCommandInstantSymbol(text, at) };
  });
  const closed = rows.filter((row) => requested.includes(row.symbol));
  if (closed.length !== 1) return [];
  const target = closed[0];
  let placed = null;
  try {
    placed = minute ? api.place(target.text, TASKS_COMMAND_INSTANT_KEY, minute) : null;
  } catch (_error) {
    placed = null;
  }
  push(
    target.at,
    target.text,
    placed && !placed.refused && typeof placed.line === "string"
      ? placed.line
      : strip(target.text),
  );
  for (const row of rows) {
    if (row === target || row.symbol === null) continue;
    if (TASKS_COMMAND_INSTANT_ANY_CLOSED.includes(row.symbol)) continue;
    push(row.at, row.text, strip(row.text));
  }
  return edits;
}

// The smallest single edit turning `before` into `after`: `{from, to,
// insert}` in UTF-16 offsets of `before`, or null when they are equal. The
// common suffix is taken first, so an inserted ` [closed_at:: M]` aligns
// as itself rather than sliding into the next field's text. A caret left
// of the change (the usual checkbox position) stays put.
function tasksCommandInstantSpan(before, after) {
  const a = String(before == null ? "" : before);
  const b = String(after == null ? "" : after);
  if (a === b) return null;
  const limit = Math.min(a.length, b.length);
  let end = 0;
  while (end < limit && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  let start = 0;
  while (start < limit - end && a[start] === b[start]) start += 1;
  return { from: start, to: a.length - end, insert: b.slice(start, b.length - end) };
}

class TaskStatusCyclerTasksCommandInstantsMixin {
  // One sample before the Tasks command: the resolver and the clock's
  // minute, or null without bob-ledger-tools (Tasks' bytes then stand).
  sampleTasksCommandInstant() {
    try {
      const api = typeof this.getTaskInstantsApi === "function" ? this.getTaskInstantsApi() : null;
      if (!api) return null;
      const clock = typeof this.getWitnessClock === "function" ? this.getWitnessClock() : null;
      return { api, minute: clock && typeof clock.minute === "string" ? clock.minute : null };
    } catch (_error) {
      return null;
    }
  }

  // Apply the planned follow-up right after the Tasks command returned, as
  // its own edit (a separate undo step, like the freshness follow-up). Only
  // replacements, so the line count and every caller's `lineDelta` hold.
  // Returns the number of lines rewritten.
  applyTasksCommandInstantFollowUp(editor, taskStatus, nextSymbol, beforeLineCount, sample) {
    try {
      if (
        !sample || !taskStatus || !editor ||
        typeof editor.getLine !== "function" || typeof editor.replaceRange !== "function"
      ) {
        return 0;
      }
      const count = typeof editor.lineCount === "function" ? editor.lineCount() : null;
      const lineDelta = Number.isInteger(beforeLineCount) && Number.isInteger(count)
        ? count - beforeLineCount
        : null;
      const edits = planTasksCommandInstantFollowUp({
        nextSymbol,
        line: taskStatus.line,
        lineDelta,
        readLine: (at) => editor.getLine(at),
        minute: sample.minute,
        api: sample.api,
      });
      let applied = 0;
      for (const edit of edits) {
        const span = tasksCommandInstantSpan(editor.getLine(edit.line), edit.text);
        if (!span) continue;
        editor.replaceRange(
          span.insert,
          { line: edit.line, ch: span.from },
          { line: edit.line, ch: span.to },
        );
        applied += 1;
      }
      return applied;
    } catch (_error) {
      return 0;
    }
  }
}
