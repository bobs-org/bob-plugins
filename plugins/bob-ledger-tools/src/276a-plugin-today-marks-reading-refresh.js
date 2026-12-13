// --- Today marks after Tasks replaces Reading-view rows -----------------
// `BobLedgerToolsTodayMarksReadingRefreshMixin` (see `310-install-methods.js`).
// The Tasks plugin replaces each task row after the Reading postprocessor
// stamps `data-bob-today-key` and paints 🍅, so this mixin schedules a
// bounded frame pass the way `279-plugin-task-theme-tasks.js` does. No
// MutationObserver. A still-detached section is retried a few frames; a
// connected section is re-applied for a short pending window so Tasks can
// finish `renderTaskLine`. Disabling or unloading drops the queue.
// Re-apply is idempotent: an existing mark is updated, never duplicated.
// Never throws.

const TODAY_MARK_READING_DETACHED_RETRIES = 3;
const TODAY_MARK_READING_PENDING_RETRIES = 60;

class BobLedgerToolsTodayMarksReadingRefreshMixin {
  // One frame callback: `requestAnimationFrame`, falling back to a 16ms
  // timeout. A method so tests can inject a manual scheduler. Never throws.
  todayMarksRequestFrame(cb) {
    try {
      if (typeof cb !== "function") {
        return;
      }
      let raf = null;
      try {
        const scope =
          typeof window !== "undefined" && window
            ? window
            : typeof globalThis !== "undefined"
              ? globalThis
              : null;
        if (scope && typeof scope.requestAnimationFrame === "function") {
          raf = scope.requestAnimationFrame;
        }
      } catch (error) {
        raf = null;
      }
      if (raf) {
        try {
          raf(cb);
        } catch (error) {
          // A throwing scheduler drops the frame silently.
        }
        return;
      }
      try {
        setTimeout(cb, 16);
      } catch (error) {
        // Timers unavailable: the frame is dropped silently.
      }
    } catch (error) {
      // Frame scheduling never throws.
    }
  }

  todayMarksCancelScheduledWork() {
    try {
      this.todayMarksReadingRefreshPending = false;
      this.todayMarksReadingRefreshQueue = [];
    } catch (error) {
      // Queue drop never throws.
    }
  }

  todayMarkStampedRowsIn(el) {
    try {
      if (!el) {
        return [];
      }
      if (typeof el.querySelectorAll === "function") {
        const found = el.querySelectorAll("li[data-bob-today-key]");
        if (found && typeof found.length === "number") {
          return Array.prototype.slice.call(found);
        }
      }
      const rows = [];
      if (typeof this.todayMarkWalkElements === "function") {
        this.todayMarkWalkElements(el, (node) => {
          if (
            this.todayMarkTag(node) === "LI" &&
            typeof this.todayMarkRowKey === "function" &&
            this.todayMarkRowKey(node)
          ) {
            rows.push(node);
          }
        });
      }
      return rows;
    } catch (error) {
      return [];
    }
  }

  // Queue one rendered section for the Tasks-replacement refresh pass.
  // Called at the end of `renderTodayMarksInWithText`. It queues `el`
  // when the section still holds a stamped row or is detached; a
  // connected section with no stamps schedules nothing. At most one
  // frame stays pending. Never throws.
  scheduleTodayMarksReadingRefresh(el) {
    try {
      if (!this.todayMarksEnabled) {
        return;
      }
      if (!el || typeof el !== "object") {
        return;
      }
      let detached = false;
      try {
        detached = el.isConnected === false;
      } catch (error) {
        detached = false;
      }
      let stamped = [];
      try {
        stamped = this.todayMarkStampedRowsIn(el);
      } catch (error) {
        stamped = [];
      }
      if (!detached && (!Array.isArray(stamped) || stamped.length === 0)) {
        return;
      }
      if (!Array.isArray(this.todayMarksReadingRefreshQueue)) {
        this.todayMarksReadingRefreshQueue = [];
      }
      this.todayMarksReadingRefreshQueue.push({
        el,
        frames: 0,
        waits: 0,
      });
      if (this.todayMarksReadingRefreshPending) {
        return;
      }
      this.todayMarksReadingRefreshPending = true;
      const self = this;
      try {
        this.todayMarksRequestFrame(function todayMarksReadingRefreshFrame() {
          try {
            self.runTodayMarksReadingRefreshFrame();
          } catch (error) {
            // The frame pass never throws.
          }
        });
      } catch (error) {
        this.todayMarksReadingRefreshPending = false;
      }
    } catch (error) {
      // Reading refresh scheduling never throws.
    }
  }

  // Drain one queued frame: retry a still-detached section for a few
  // frames, and re-apply marks to stamped rows in a connected section
  // for a short pending window so Tasks can replace the row. Exhausted
  // entries are dropped silently. A frame that runs after marks are
  // disabled drops its queue untouched. Never throws.
  runTodayMarksReadingRefreshFrame() {
    try {
      this.todayMarksReadingRefreshPending = false;
      if (!this.todayMarksEnabled) {
        this.todayMarksReadingRefreshQueue = [];
        return;
      }
      const queued = Array.isArray(this.todayMarksReadingRefreshQueue)
        ? this.todayMarksReadingRefreshQueue
        : [];
      this.todayMarksReadingRefreshQueue = [];
      if (queued.length === 0) {
        return;
      }
      let again = false;
      for (const entry of queued) {
        try {
          if (!entry || !entry.el) {
            continue;
          }
          let detached = false;
          try {
            detached = entry.el.isConnected === false;
          } catch (error) {
            detached = false;
          }
          if (detached) {
            const frames =
              (typeof entry.frames === "number" ? entry.frames : 0) + 1;
            if (frames <= TODAY_MARK_READING_DETACHED_RETRIES) {
              this.todayMarksReadingRefreshQueue.push({
                el: entry.el,
                frames,
                waits: typeof entry.waits === "number" ? entry.waits : 0,
              });
              again = true;
            }
            continue;
          }
          let rows = [];
          try {
            rows = this.todayMarkStampedRowsIn(entry.el);
          } catch (error) {
            rows = [];
          }
          if (!Array.isArray(rows)) {
            rows = [];
          }
          for (const li of rows) {
            try {
              const key =
                typeof this.todayMarkRowKey === "function"
                  ? this.todayMarkRowKey(li)
                  : "";
              if (!key) {
                continue;
              }
              const tooltip =
                typeof this.todayMarkDesiredForRow === "function"
                  ? this.todayMarkDesiredForRow(li, key)
                  : null;
              if (typeof this.todayMarkApplyToRow === "function") {
                this.todayMarkApplyToRow(li, key, tooltip);
              }
            } catch (error) {
              continue;
            }
          }
          const waits =
            (typeof entry.waits === "number" ? entry.waits : 0) + 1;
          if (waits <= TODAY_MARK_READING_PENDING_RETRIES) {
            this.todayMarksReadingRefreshQueue.push({
              el: entry.el,
              frames: typeof entry.frames === "number" ? entry.frames : 0,
              waits,
            });
            again = true;
          }
        } catch (error) {
          continue;
        }
      }
      if (again && this.todayMarksReadingRefreshQueue.length > 0) {
        this.todayMarksReadingRefreshPending = true;
        const self = this;
        try {
          this.todayMarksRequestFrame(function todayMarksReadingRefreshRetry() {
            try {
              self.runTodayMarksReadingRefreshFrame();
            } catch (error) {
              // The frame pass never throws.
            }
          });
        } catch (error) {
          this.todayMarksReadingRefreshPending = false;
        }
      }
    } catch (error) {
      // The frame pass never throws.
    }
  }
}
