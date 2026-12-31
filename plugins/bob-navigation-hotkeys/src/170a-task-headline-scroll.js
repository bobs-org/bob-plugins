// A jump that lands on a task puts the task's headline at the top of the pane,
// like Vim's `zt`. Any other line keeps the centered landing above.
//
// Cards above the headline can redraw for a second or two after a landing, so a
// landing scrolls at once and then re-checks a few times. Bryan's own keys,
// wheel, touches, and clicks end the re-checks: his scrolling always wins.
const TASK_HEADLINE_RECHECK_MS = Object.freeze([150, 400, 1000]);
// CodeMirror's own margin for a `y: "start"` scroll.
const TASK_HEADLINE_TOP_MARGIN_PX = 5;
const TASK_HEADLINE_TOLERANCE_PX = 1;
const TASK_HEADLINE_ROOM_CLASS = "bob-nav-headline-room";
const TASK_HEADLINE_ROOM_VARIABLE = "--bob-nav-headline-room";
const TASK_HEADLINE_STOP_EVENTS = Object.freeze([
  "keydown",
  "wheel",
  "touchstart",
  "pointerdown",
  "mousedown",
]);

function isEditorTaskLine(editor, line) {
  if (
    !editor ||
    typeof editor.getValue !== "function" ||
    !Number.isInteger(line) ||
    line < 0
  ) {
    return false;
  }
  try {
    return Boolean(isObsidianTaskAtLine(String(editor.getValue() || ""), line));
  } catch (_error) {
    return false;
  }
}

// Whether a measured headline is where it belongs, and whether the note is too
// short below it to get there. A headline the note's own top holds down (the
// scroll is already at zero) is as high as it can go.
function measureTaskHeadlineFit({ lineTop, viewTop, marginTop, scrollTop, maxScrollTop }) {
  const offset =
    lineTop - viewTop - (marginTop || 0) - TASK_HEADLINE_TOP_MARGIN_PX;
  if (![offset, scrollTop, maxScrollTop].every(Number.isFinite)) {
    return { aligned: false, needsRoom: false };
  }
  const target = Math.max(0, scrollTop + offset);
  return {
    aligned: Math.abs(target - scrollTop) <= TASK_HEADLINE_TOLERANCE_PX,
    needsRoom: target - maxScrollTop > TASK_HEADLINE_TOLERANCE_PX,
  };
}

function taskHeadlineScrollMarginTop(cm) {
  let top = 0;
  try {
    const facet = EditorView && EditorView.scrollMargins;
    const sources = facet && typeof cm.state.facet === "function"
      ? cm.state.facet(facet)
      : [];
    for (const source of sources || []) {
      const margins = source(cm);
      if (margins && Number.isFinite(margins.top)) {
        top = Math.max(top, margins.top);
      }
    }
  } catch (_error) {
    return top;
  }
  return top;
}

// Null when the editor cannot be measured.
function readTaskHeadlineFit(cm, line) {
  try {
    const scrollDOM = cm.scrollDOM;
    const from = cm.state.doc.line(line + 1).from;
    let rect = cm.coordsAtPos(from);
    if (!rect && typeof cm.lineBlockAt === "function") {
      // Not drawn yet: CodeMirror's height estimate says if room is missing.
      rect = { top: cm.documentTop + cm.lineBlockAt(from).top };
    }
    if (!rect) {
      return null;
    }
    return measureTaskHeadlineFit({
      lineTop: rect.top,
      viewTop: scrollDOM.getBoundingClientRect().top,
      marginTop: taskHeadlineScrollMarginTop(cm),
      scrollTop: scrollDOM.scrollTop,
      maxScrollTop: scrollDOM.scrollHeight - scrollDOM.clientHeight,
    });
  } catch (_error) {
    return null;
  }
}

function isTaskHeadlineEditorHidden(cm) {
  const scrollDOM = cm && cm.scrollDOM;
  return Boolean(scrollDOM && scrollDOM.clientHeight === 0);
}

function findTaskHeadlineView(plugin, editor) {
  let found = null;
  try {
    plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (!found && leaf && leaf.view && leaf.view.editor === editor) {
        found = leaf.view;
      }
    });
  } catch (_error) {
    return null;
  }
  return found;
}

function taskHeadlineResizeObserver(cm, callback) {
  try {
    const win = cm.scrollDOM.ownerDocument.defaultView;
    const observer = new win.ResizeObserver(callback);
    observer.observe(cm.scrollDOM);
    return observer;
  } catch (_error) {
    return null;
  }
}

function clearTaskHeadlineRoom(plugin, editor) {
  const room = plugin.taskHeadlineRooms && plugin.taskHeadlineRooms.get(editor);
  if (!room) {
    return;
  }
  plugin.taskHeadlineRooms.delete(editor);
  if (room.observer) {
    room.observer.disconnect();
  }
  room.sizer.classList.remove(TASK_HEADLINE_ROOM_CLASS);
  room.sizer.style.removeProperty(TASK_HEADLINE_ROOM_VARIABLE);
}

// Lets the last lines of a note reach the top of the pane. Obsidian owns
// `--editor-bottom-space` and rewrites it on every resize, so this sets a
// variable of its own, and styles.css maps one to the other.
function addTaskHeadlineRoom(plugin, editor) {
  const cm = editor.cm;
  if (!plugin.taskHeadlineRooms) {
    plugin.taskHeadlineRooms = new Map();
  }
  if (plugin.taskHeadlineRooms.has(editor)) {
    return;
  }
  const sizer = cm.scrollDOM.querySelector(".cm-sizer");
  if (!sizer) {
    return;
  }
  const fit = () => {
    const height = cm.scrollDOM.clientHeight;
    if (height > 0) {
      sizer.style.setProperty(TASK_HEADLINE_ROOM_VARIABLE, `${height}px`);
    }
  };
  fit();
  sizer.classList.add(TASK_HEADLINE_ROOM_CLASS);
  const view = findTaskHeadlineView(plugin, editor);
  plugin.taskHeadlineRooms.set(editor, {
    sizer,
    file: view && view.file,
    observer: taskHeadlineResizeObserver(cm, fit),
  });
}

function cancelTaskHeadlineHold(plugin, editor) {
  const hold = plugin && plugin.taskHeadlineHolds && plugin.taskHeadlineHolds.get(editor);
  if (hold) {
    hold.stop();
  }
}

// Scrolls the task at `line` to the top and keeps it there while the note
// settles. In a hidden tab it waits until the tab first shows. Returns false
// when there is nothing it can scroll.
function holdTaskHeadlineAtTop(plugin, editor, line) {
  if (!plugin || !editor) {
    return false;
  }
  // A tab that just changed notes must not keep the last note's room.
  pruneTaskHeadlines(plugin);
  cancelTaskHeadlineHold(plugin, editor);
  if (plugin.pendingOpenTaskJumpCenterEditor === editor) {
    cancelDeferred(plugin.pendingOpenTaskJumpCenterDeferred);
    plugin.pendingOpenTaskJumpCenterDeferred = null;
    plugin.pendingOpenTaskJumpCenterEditor = null;
  }

  const cm = editor.cm;
  const hidden = isTaskHeadlineEditorHidden(cm);
  const view = findTaskHeadlineView(plugin, editor);
  if (hidden && view && typeof view.getMode === "function" && view.getMode() === "preview") {
    // Reading view shows its own copy of the note.
    return false;
  }
  if (!hidden && !scrollEditorLineToTop(editor, line)) {
    if (typeof editor.scrollIntoView !== "function") {
      return false;
    }
    try {
      editor.scrollIntoView({ from: { line, ch: 0 }, to: { line, ch: 0 } }, true);
    } catch (_error) {
      return false;
    }
    return true;
  }
  if (!cm || !cm.scrollDOM || typeof cm.scrollDOM.addEventListener !== "function") {
    return !hidden;
  }

  const root = cm.dom || cm.scrollDOM;
  const win = root.ownerDocument && root.ownerDocument.defaultView;
  const clock = win && win.performance;
  const startedAt = clock ? clock.now() : 0;
  const file = view && view.file;
  const text = getEditorLineText(editor, line);
  const hold = {
    line,
    doc: cm.state.doc,
    cursorLine: null,
    waiting: false,
    stopped: false,
    frame: null,
    timers: [],
    observer: null,
  };
  const cursorLine = () => {
    const cursor = getEditorCursor(editor);
    return cursor ? cursor.line : null;
  };
  hold.cursorLine = cursorLine();

  const clearChecks = () => {
    cancelDeferred(hold.frame);
    hold.frame = null;
    hold.timers.forEach((timer) => clearTimeout(timer));
    hold.timers = [];
  };
  const onInput = (event) => {
    // The key or click that made the jump can still be on its way here.
    if (event && event.timeStamp > 0 && event.timeStamp <= startedAt) {
      return;
    }
    hold.stop();
  };
  hold.stop = () => {
    if (hold.stopped) {
      return;
    }
    hold.stopped = true;
    clearChecks();
    if (hold.observer) {
      hold.observer.disconnect();
    }
    for (const name of TASK_HEADLINE_STOP_EVENTS) {
      root.removeEventListener(name, onInput, true);
    }
    if (plugin.taskHeadlineHolds.get(editor) === hold) {
      plugin.taskHeadlineHolds.delete(editor);
    }
  };

  const isCurrent = () => {
    const shown = findTaskHeadlineView(plugin, editor);
    if (view && (!shown || shown.file !== file)) {
      return false;
    }
    if (hold.waiting) {
      // Bob may write above the task while the tab is hidden. The cursor moves
      // with the task, so follow it if it is still on the same text.
      const at = cursorLine();
      if (at === null || getEditorLineText(editor, at) !== text) {
        return false;
      }
      hold.line = at;
      hold.cursorLine = at;
      hold.doc = cm.state.doc;
      return true;
    }
    return cursorLine() === hold.cursorLine && cm.state.doc === hold.doc;
  };
  const align = () => {
    let fit = readTaskHeadlineFit(cm, hold.line);
    if (fit && fit.needsRoom) {
      addTaskHeadlineRoom(plugin, editor);
      fit = { aligned: false };
    }
    if (!fit || !fit.aligned) {
      scrollEditorLineToTop(editor, hold.line);
    }
  };
  const check = () => {
    if (hold.stopped) {
      return;
    }
    if (!isCurrent()) {
      hold.stop();
      return;
    }
    if (isTaskHeadlineEditorHidden(cm)) {
      wait();
      return;
    }
    align();
  };
  const schedule = () => {
    // The next frame also covers Vim's trailing cursor scroll.
    hold.frame = deferToNextFrame(() => {
      hold.frame = null;
      check();
    });
    hold.timers = TASK_HEADLINE_RECHECK_MS.map((delay, index) =>
      setTimeout(() => {
        check();
        if (index === TASK_HEADLINE_RECHECK_MS.length - 1 && !hold.waiting) {
          hold.stop();
        }
      }, delay),
    );
  };
  const show = () => {
    if (hold.stopped || !hold.waiting || isTaskHeadlineEditorHidden(cm)) {
      return;
    }
    if (!isCurrent()) {
      hold.stop();
      return;
    }
    hold.waiting = false;
    if (hold.observer) {
      hold.observer.disconnect();
      hold.observer = null;
    }
    align();
    schedule();
  };
  function wait() {
    if (hold.waiting) {
      return;
    }
    hold.waiting = true;
    clearChecks();
    hold.observer = taskHeadlineResizeObserver(cm, show);
    if (!hold.observer) {
      hold.stop();
    }
  }

  if (!plugin.taskHeadlineHolds) {
    plugin.taskHeadlineHolds = new Map();
  }
  plugin.taskHeadlineHolds.set(editor, hold);
  for (const name of TASK_HEADLINE_STOP_EVENTS) {
    root.addEventListener(name, onInput, { capture: true, passive: true });
  }
  if (hidden) {
    wait();
    return true;
  }
  const fit = readTaskHeadlineFit(cm, line);
  if (fit && fit.needsRoom) {
    addTaskHeadlineRoom(plugin, editor);
    scrollEditorLineToTop(editor, line);
  }
  schedule();
  return true;
}

// For callers that move the cursor themselves. Returns false, having done
// nothing, when `line` is not a task.
function holdTaskHeadlineIfTask(plugin, editor, line) {
  return isEditorTaskLine(editor, line) && holdTaskHeadlineAtTop(plugin, editor, line);
}

// The landing every Bob jump ends in. Returns false if the cursor cannot move.
function landEditorOnLine(plugin, editor, position) {
  const { line, ch = 0 } = position;
  if (isEditorTaskLine(editor, line)) {
    if (!setEditorCursorWithoutScroll(editor, { line, ch })) {
      return false;
    }
    holdTaskHeadlineAtTop(plugin, editor, line);
    return true;
  }
  cancelTaskHeadlineHold(plugin, editor);
  if (!setEditorCursor(editor, { line, ch })) {
    return false;
  }
  scheduleOpenTaskJumpCenter(plugin, editor, line, ch);
  return true;
}

// Drops holds and room whose editor closed or shows another note.
function pruneTaskHeadlines(plugin) {
  for (const editor of [...(plugin.taskHeadlineRooms || new Map()).keys()]) {
    const view = findTaskHeadlineView(plugin, editor);
    if (!view || view.file !== plugin.taskHeadlineRooms.get(editor).file) {
      clearTaskHeadlineRoom(plugin, editor);
    }
  }
  for (const editor of [...(plugin.taskHeadlineHolds || new Map()).keys()]) {
    if (!findTaskHeadlineView(plugin, editor)) {
      cancelTaskHeadlineHold(plugin, editor);
    }
  }
}

function teardownTaskHeadlines(plugin) {
  for (const editor of [...(plugin.taskHeadlineHolds || new Map()).keys()]) {
    cancelTaskHeadlineHold(plugin, editor);
  }
  for (const editor of [...(plugin.taskHeadlineRooms || new Map()).keys()]) {
    clearTaskHeadlineRoom(plugin, editor);
  }
}
