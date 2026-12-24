// Tier-1 settle for Ctrl+Shift+Enter target-note writes (bob-cli-q4.11).
// Looks up bob-ledger-tools `taskSettle` v1 at call time. Missing, older,
// or throwing providers leave the existing gesture write in place so
// reconcile can heal on its next tick.

function lookupTaskSettle(app) {
  try {
    const plugins = app && app.plugins;
    const byId = plugins && plugins.plugins ? plugins.plugins["bob-ledger-tools"] : null;
    const holder =
      byId ||
      (plugins && typeof plugins.getPlugin === "function"
        ? plugins.getPlugin("bob-ledger-tools")
        : null);
    const settle = holder && holder.api && holder.api.taskSettle;
    if (!settle || settle.version !== 1) return null;
    return settle;
  } catch (_error) {
    return null;
  }
}

function flushTaskSettlePending(app) {
  const settle = lookupTaskSettle(app);
  if (!settle || typeof settle.flushPending !== "function") return [];
  try {
    const flushed = settle.flushPending();
    return Array.isArray(flushed) ? flushed : [];
  } catch (_error) {
    return [];
  }
}

function taskSettleTodayText(now) {
  return formatCalendarDate(localTodayParts(now));
}

function settleClosedNoteContents(app, path, contents, today) {
  const settle = lookupTaskSettle(app);
  if (!settle || typeof settle.settleNote !== "function") return contents;
  try {
    const result = settle.settleNote({
      path,
      contents,
      today,
    });
    if (result && typeof result.contents === "string") return result.contents;
  } catch (_error) {
    // Provider skew or exception leaves the existing gesture write intact.
  }
  return contents;
}

function planTaskIdentityFromPlan(plan) {
  if (!plan || !Array.isArray(plan.edits) || plan.edits.length === 0) return null;
  const first = plan.edits[0];
  if (!first || typeof first.replacement !== "string") return null;
  const identity = { text: first.replacement };
  const blockId = typeof getTrailingBlockId === "function" ? getTrailingBlockId(first.replacement) : null;
  if (blockId) identity.blockId = blockId;
  return identity;
}

// Record one Ctrl+O jump through nav's additive `api.recordJump(from, to)`.
// Both ends are zero-based `{ path, line, ch }`. Missing, older, or throwing
// navs record nothing.
function recordNavJump(app, from, to) {
  try {
    if (!from || !to) return false;
    const nav = app && app.plugins && app.plugins.plugins
      ? app.plugins.plugins["bob-navigation-hotkeys"]
      : null;
    const api = nav && nav.api;
    if (!api || typeof api.recordJump !== "function") return false;
    return api.recordJump(from, to) === true;
  } catch (_error) {
    return false;
  }
}

function navJumpPosition(path, position) {
  if (!path || !position || !Number.isInteger(position.line) || position.line < 0) return null;
  return { path, line: position.line, ch: Number.isInteger(position.ch) ? position.ch : 0 };
}

// The jump a settle asks its consumer to record: from the moved task to the
// cursor that stayed behind. Null when the task did not move out from under it.
function settledTaskJump(path, result) {
  const target = result && result.jumpTarget;
  const from = target ? navJumpPosition(target.path || path, target) : null;
  const to = navJumpPosition(path, result && result.cursor);
  return from && to ? { from, to } : null;
}

// One link attempt's Ctrl+O jump, recorded at most once. `onSettled` takes the
// task write's settle result and records it straight away, unless an inbox
// route is about to move the task again; then the jump waits for `flush` (the
// task stayed in the inbox) or `routed` (it now lives in the destination).
function createPomodoroLinkJump(plugin, source, routeGate) {
  const moves = Boolean(routeGate && routeGate.kind === "move");
  let pending = null;
  const flush = () => {
    const jump = pending;
    pending = null;
    return jump ? recordNavJump(plugin.app, jump.from, jump.to) : false;
  };
  return {
    flush,
    onSettled(result) {
      pending = settledTaskJump(source.sourcePath, result);
      if (!moves) flush();
    },
    // `anchor` is nav's one-based `destinationAnchor`. The move can shift the
    // inbox cursor again, so the stay end is read now, not from the settle.
    routed(anchor) {
      pending = null;
      if (!anchor || !Number.isInteger(anchor.line)) return false;
      const { editor } = source;
      const cursor = editor && typeof editor.getCursor === "function" ? editor.getCursor() : null;
      return recordNavJump(
        plugin.app,
        navJumpPosition(anchor.path || routeGate.path, { line: anchor.line - 1, ch: 0 }),
        navJumpPosition(source.sourcePath, cursor),
      );
    },
  };
}

// `onSettled` observes the applied result; its errors never undo the write.
function applySettledGestureToEditor(plugin, editor, path, expected, contents, identity, onSettled) {
  const settle = lookupTaskSettle(plugin && plugin.app);
  if (!settle || typeof settle.applyToEditor !== "function") return false;
  try {
    const now = plugin && typeof plugin.now === "function" ? plugin.now() : new Date();
    const options = {
      expected,
      contents,
      today: taskSettleTodayText(now),
    };
    if (identity) options.identity = identity;
    const result = settle.applyToEditor(editor, path, options);
    if (!result || !result.applied) return false;
    if (typeof onSettled === "function") {
      try {
        onSettled(result);
      } catch (_error) {
        // The write landed; falling through would apply it twice.
      }
    }
    return true;
  } catch (_error) {
    return false;
  }
}
