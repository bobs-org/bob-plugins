// Shared walk landing: the cursor-moving core behind `]s`, `]w`, and `]b`.
// `landOnReviewQueueEntry` (review advance) is a thin wrapper that calls
// this and then records the review landing; the lane walk calls this
// directly so a `]w` landing never touches the `]s` walk.
//
// Every landing holds back bob-ledger-tools' refresh lanes until the note it
// opened has painted, so the note never waits behind a repaint. An older
// bob-ledger-tools has no hold, and the walk lands without one.
const WALK_LANDING_SETTLE_TIMEOUT_MS = 1500;
const WALK_LANDING_PAINT_FALLBACK_MS = 100;
const WALK_NO_REFRESH_HOLD = () => {};

// Two frames after the landing settles, its note is on screen. A hidden window
// gets no frames, so a timer releases the hold there.
function releaseWalkHoldAfterPaint(settled, release) {
  if (release === WALK_NO_REFRESH_HOLD) {
    return;
  }
  const waitForPaint = () => {
    const fallback = setTimeout(release, WALK_LANDING_PAINT_FALLBACK_MS);
    deferToNextFrame(() =>
      deferToNextFrame(() => {
        clearTimeout(fallback);
        release();
      }),
    );
  };
  Promise.resolve(settled).then(waitForPaint, waitForPaint);
}

class BobNavigationHotkeysWalkLandingMixin {
  // Take `bob-ledger-tools.api.landingHold` v1. Never throws; always returns a
  // release function that is safe to call twice.
  takeWalkRefreshHold() {
    try {
      const holder = this.app.plugins.plugins["bob-ledger-tools"];
      const landingHold = holder && holder.api && holder.api.landingHold;
      if (
        !landingHold ||
        !(Number(landingHold.version) >= 1) ||
        typeof landingHold.take !== "function"
      ) {
        return WALK_NO_REFRESH_HOLD;
      }
      const release = landingHold.take();
      if (typeof release !== "function") {
        return WALK_NO_REFRESH_HOLD;
      }
      return () => {
        try {
          release();
        } catch (_error) {
          // The hold has its own deadline.
        }
      };
    } catch (_error) {
      return WALK_NO_REFRESH_HOLD;
    }
  }

  // Resolves `{ ok, stale, settled }`, plus `openedNote: true` when the row is
  // in another note. `options.isCurrent` lets the caller give up on a slow
  // landing: once it returns false, no note opens and the result is
  // `{ ok: false, expired: true }`.
  async landOnWalkEntry(entry, options = {}) {
    const releaseHold = this.takeWalkRefreshHold();
    const isCurrent =
      options && typeof options.isCurrent === "function"
        ? options.isCurrent
        : () => true;
    let landed = null;
    try {
      landed = await this.moveToWalkEntry(entry, { ...options, isCurrent });
      return landed.ok || isCurrent()
        ? landed
        : { ok: false, stale: false, expired: true, settled: landed.settled };
    } finally {
      if (landed && landed.ok && landed.openedNote) {
        releaseWalkHoldAfterPaint(landed.settled, releaseHold);
      } else {
        releaseHold();
      }
    }
  }

  async moveToWalkEntry(entry, options) {
    const jumpOrigin = options.jumpOrigin || null;
    const resolveLine =
      typeof options.resolveLine === "function"
        ? options.resolveLine
        : null;
    const path = entry && typeof entry.path === "string" ? entry.path : "";
    if (!path) {
      return { ok: false, stale: true, settled: Promise.resolve(false) };
    }
    const activeView = this.getActiveMarkdownView();
    const activeEditor = activeView && activeView.editor;
    const sameNote = Boolean(
      activeView &&
        activeView.file &&
        activeView.file.path === path &&
        activeEditor &&
        typeof activeEditor.getValue === "function",
    );
    let content = null;
    let file =
      activeView && activeView.file && activeView.file.path === path
        ? activeView.file
        : null;
    if (sameNote) {
      content = String(activeEditor.getValue() || "");
    } else {
      const vault = this.app && this.app.vault;
      file =
        file ||
        (vault && typeof vault.getAbstractFileByPath === "function"
          ? vault.getAbstractFileByPath(path)
          : null);
      if (!file) {
        return { ok: false, stale: true, settled: Promise.resolve(false) };
      }
      content = await this.readLinkPickerNoteContent(path, file);
      if (content === null) {
        return { ok: false, stale: false, settled: Promise.resolve(false) };
      }
    }
    let resolved = null;
    try {
      resolved = resolveLine
        ? resolveLine(content)
        : resolveReviewQueueLine(content, entry);
    } catch (_error) {
      resolved = null;
    }
    const line = resolved && resolved.line;
    const ch = resolveLine && Number.isInteger(resolved && resolved.ch) && resolved.ch >= 0
      ? resolved.ch
      : 0;
    if (!resolved || resolved.ok !== true || !Number.isInteger(line) || line < 0) {
      return { ok: false, stale: true, settled: Promise.resolve(false) };
    }
    if (sameNote) {
      if (!setEditorCursor(activeEditor, { line, ch })) {
        return { ok: false, stale: false, settled: Promise.resolve(false) };
      }
      scheduleOpenTaskJumpCenter(this, activeEditor, line, ch);
      if (jumpOrigin) {
        try {
          const jumpContext =
            this.createVimJumpContextWithOrigin(jumpOrigin);
          if (jumpContext) {
            const settled = this.enqueueVimJumpContextTransition(
              jumpContext,
              { path, line, ch },
              { expectedPath: path },
            );
            if (settled && typeof settled.catch === "function") {
              settled.catch(() => false);
            }
          }
        } catch (error) {
          // Jump history is best-effort after a successful landing.
        }
      }
      return { ok: true, stale: false, settled: Promise.resolve(true) };
    }
    const opened = await openMarkdownFileWithLeafReuse(
      this,
      file,
      `Review jump, but could not open ${path}`,
      options.isCurrent,
    );
    if (!opened || !options.isCurrent()) {
      return { ok: false, stale: false, settled: Promise.resolve(false) };
    }
    let settleResolve = null;
    const settled = new Promise((resolve) => {
      settleResolve = resolve;
    });
    let settledDone = false;
    const settleOnce = (value) => {
      if (settledDone) {
        return;
      }
      settledDone = true;
      try {
        settleResolve(value);
      } catch (error) {
        // Best-effort settle only.
      }
    };
    const timer =
      typeof setTimeout === "function"
        ? setTimeout(() => settleOnce(false), WALK_LANDING_SETTLE_TIMEOUT_MS)
        : null;
    const finishTimer = () => {
      if (timer !== null && typeof clearTimeout === "function") {
        clearTimeout(timer);
      }
    };
    void finishTimer;
    const wrappedSettle = (value) => {
      finishTimer();
      settleOnce(value);
    };
    if (jumpOrigin) {
      let jumpContext = null;
      try {
        jumpContext = this.createVimJumpContextWithOrigin(jumpOrigin);
      } catch (error) {
        jumpContext = null;
      }
      if (jumpContext) {
        const completion = {
          token: jumpContext.token,
          resolve: (result) => {
            try {
              if (result && result.ok && result.destination) {
                const transition = this.enqueueVimJumpContextTransition(
                  jumpContext,
                  result.destination,
                  { expectedPath: path },
                );
                if (transition && typeof transition.catch === "function") {
                  transition.catch(() => false);
                }
              }
            } catch (error) {
              // Jump history is best-effort after a successful landing.
            } finally {
              wrappedSettle(Boolean(result && result.ok));
            }
          },
        };
        this.jumpOrDeferTaskMoveDestination(
          path,
          resolveLine
            ? { line, ch, resolve: resolveLine }
            : { line, text: entry.originalMarkdown },
          TASK_MOVE_DESTINATION_JUMP_RETRIES,
          completion,
        );
      } else {
        this.jumpOrDeferTaskMoveDestination(
          path,
          resolveLine
            ? { line, ch, resolve: resolveLine }
            : { line, text: entry.originalMarkdown },
          TASK_MOVE_DESTINATION_JUMP_RETRIES,
          (result) => wrappedSettle(Boolean(result && result.ok)),
        );
        if (timer === null) {
          wrappedSettle(true);
        }
      }
    } else {
      this.jumpOrDeferTaskMoveDestination(
        path,
        resolveLine
          ? { line, ch, resolve: resolveLine }
          : { line, text: entry.originalMarkdown },
        TASK_MOVE_DESTINATION_JUMP_RETRIES,
        (result) => wrappedSettle(Boolean(result && result.ok)),
      );
      if (timer === null) {
        wrappedSettle(true);
      }
    }
    return { ok: true, stale: false, openedNote: true, settled };
  }
}
