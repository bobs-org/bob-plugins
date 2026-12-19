// Today-walk runtime: `]t` / `[t` step, `]T` / `[T` jump to the first
// walked task of the next / previous occupied open Pomodoro.
// Navigation-only: never writes, never touches the `]s` or `]w` walk state.
class BobNavigationHotkeysTodayWalkMixin {
  consumePendingTodayWalkRepeat(options) {
    if (options && options.repeat !== undefined && options.repeat !== null) {
      return normalizeVimRepeat(options.repeat);
    }
    try {
      const view = this.getActiveMarkdownView();
      const editor = view && view.editor;
      if (!editor || !this.isVimNormalModeEditor(editor, view)) {
        return 1;
      }
      const cm = this.resolveVimCodeMirror(editor, view);
      const pending = getPendingVimRepeat(cm);
      if (!pending.explicit) {
        return 1;
      }
      resetPendingVimInputState(cm, "counted-today-walk");
      return normalizeVimRepeat(pending.repeat);
    } catch (error) {
      return 1;
    }
  }

  todayWalkQueueUnavailableNotice(queue) {
    if (!queue || queue.available !== false) {
      return null;
    }
    if (queue.reason === "today") {
      return TODAY_WALK_TODAY_NOTICE;
    }
    return TODAY_WALK_TASKS_NOTICE;
  }

  async jumpToTodayTask(direction, options = {}) {
    if (this.reviewWalkBusy()) {
      return false;
    }
    const step = direction < 0 ? -1 : 1;
    const groupJump = Boolean(options && options.groupJump === true);
    const repeat = this.consumePendingTodayWalkRepeat(options);
    const run = async () => {
      const api = getTodayWalkApi(this.app);
      if (!api) {
        new Notice(TODAY_WALK_API_REQUIRED_NOTICE);
        return false;
      }
      const jumpOrigin = this.getReviewWalkOriginCursor();
      const todayText = this.laneReleaseDateText({});
      let queue = null;
      try {
        queue = api.queue();
      } catch (error) {
        queue = null;
      }
      if (!queue || typeof queue !== "object") {
        new Notice(TODAY_WALK_API_REQUIRED_NOTICE);
        return false;
      }
      if (queue.available === false) {
        new Notice(
          this.todayWalkQueueUnavailableNotice(queue) || TODAY_WALK_TASKS_NOTICE,
        );
        return false;
      }
      const cursor = this.getReviewJumpCursor();
      const anchor =
        this.todayWalkAnchor && typeof this.todayWalkAnchor === "object"
          ? this.todayWalkAnchor
          : null;
      const planFrom = (snapshot) => {
        const args = {
          direction: step,
          cursor,
          anchor,
          todayText,
          repeat,
        };
        return groupJump
          ? planTodayWalkGroupJump(snapshot, args)
          : planTodayWalkJump(snapshot, args);
      };
      let entries = Array.isArray(queue.entries) ? queue.entries : [];
      let groups = Array.isArray(queue.groups) ? queue.groups : [];
      if (entries.length === 0) {
        this.todayWalkAnchor = null;
        showTodayWalkNotice(
          this,
          buildTodayWalkEmptyNoticeModel(queue.counts || {}),
        );
        return false;
      }
      let plan = planFrom(queue);
      if (!plan || plan.kind === "empty") {
        this.todayWalkAnchor = null;
        showTodayWalkNotice(
          this,
          buildTodayWalkEmptyNoticeModel(queue.counts || {}),
        );
        return false;
      }
      const resolveLine = (content) =>
        todayWalkResolveEntryLine(content, plan.entry);
      // A single-item self-wrap re-lands in place: skip the jump origin so
      // no duplicate `<C-o>` history entry is recorded.
      const originForLanding =
        plan.alreadyThere === true ? null : jumpOrigin;
      let landed = await this.landOnWalkEntry(plan.entry, {
        jumpOrigin: originForLanding,
        resolveLine,
      });
      if (!landed.ok && landed.stale) {
        try {
          queue = api.queue();
        } catch (error) {
          queue = null;
        }
        if (!queue || typeof queue !== "object") {
          new Notice(TODAY_WALK_API_REQUIRED_NOTICE);
          return false;
        }
        if (queue.available === false) {
          new Notice(
            this.todayWalkQueueUnavailableNotice(queue) ||
              TODAY_WALK_TASKS_NOTICE,
          );
          return false;
        }
        entries = Array.isArray(queue.entries) ? queue.entries : [];
        groups = Array.isArray(queue.groups) ? queue.groups : [];
        if (entries.length === 0) {
          this.todayWalkAnchor = null;
          showTodayWalkNotice(
            this,
            buildTodayWalkEmptyNoticeModel(queue.counts || {}),
          );
          return false;
        }
        plan = planFrom(queue);
        if (!plan || plan.kind === "empty") {
          this.todayWalkAnchor = null;
          showTodayWalkNotice(
            this,
            buildTodayWalkEmptyNoticeModel(queue.counts || {}),
          );
          return false;
        }
        landed = await this.landOnWalkEntry(plan.entry, {
          jumpOrigin: plan.alreadyThere === true ? null : jumpOrigin,
          resolveLine: (content) =>
            todayWalkResolveEntryLine(content, plan.entry),
        });
      }
      if (!landed.ok) {
        new Notice(
          landed.stale ? TODAY_WALK_STALE_NOTICE : TODAY_WALK_JUMP_FAILURE_NOTICE,
        );
        return false;
      }
      try {
        if (landed.settled && typeof landed.settled.then === "function") {
          await landed.settled;
        }
      } catch (error) {
        // Settling never fails the landing.
      }
      const landedGroups = Array.isArray(queue.groups) ? queue.groups : groups;
      const landedEntries = Array.isArray(queue.entries)
        ? queue.entries
        : entries;
      const landedIndex =
        Number.isInteger(plan.index) &&
        plan.index >= 0 &&
        plan.index < landedEntries.length &&
        landedEntries[plan.index] === plan.entry
          ? plan.index
          : landedEntries.findIndex(
              (entry) =>
                entry === plan.entry ||
                (entry &&
                  plan.entry &&
                  entry.key === plan.entry.key),
            );
      this.todayWalkAnchor = buildTodayWalkAnchor(
        landedEntries,
        landedGroups,
        landedIndex,
        todayText,
      );
      let workLog = null;
      try {
        const view = this.getActiveMarkdownView();
        const editor = view && view.editor;
        if (
          view &&
          view.file &&
          view.file.path === plan.entry.path &&
          editor &&
          typeof editor.getValue === "function" &&
          typeof editor.getCursor === "function"
        ) {
          const cursorPos = getEditorCursor(editor);
          const content = String(editor.getValue() || "");
          if (cursorPos) {
            workLog = readLatestWorkLog(content, cursorPos.line);
          }
        } else {
          const file = plan.entry.path
            ? this.app &&
              this.app.vault &&
              typeof this.app.vault.getAbstractFileByPath === "function"
              ? this.app.vault.getAbstractFileByPath(plan.entry.path)
              : null
            : null;
          if (file) {
            const content = await this.readLinkPickerNoteContent(
              plan.entry.path,
              file,
            );
            if (typeof content === "string") {
              const resolved = resolveReviewQueueLine(content, plan.entry);
              if (resolved.ok) {
                workLog = readLatestWorkLog(content, resolved.line);
              }
            }
          }
        }
      } catch (error) {
        workLog = null;
      }
      const model = buildTodayWalkNoticeModel(plan.entry, {
        rank: plan.rank,
        total: plan.total,
        wrapped: plan.wrapped,
        list: landedEntries,
        groups: landedGroups,
        workLog,
        dailyPath: queue.dailyPath,
      });
      showTodayWalkNotice(this, model);
      return true;
    };
    const previous = this.todayWalkChain || Promise.resolve();
    const chained = previous.then(run, run);
    this.todayWalkChain = chained.then(
      () => undefined,
      () => undefined,
    );
    return chained;
  }
}
