function runPickerLatchedGesture(picker, run, options = {}) {
  picker.opening = true;
  return Promise.resolve()
    .then(run)
    .then((applied) => {
      if (
        applied === true &&
        picker.pickerOpen !== false &&
        typeof picker.close === "function"
      ) {
        picker.close();
      }
      return applied;
    })
    .catch((error) => {
      console.error("[bob-navigation-hotkeys] picker gesture failed", error);
      try {
        if (typeof options.onError === "function") {
          options.onError(error);
        } else {
          new Notice("Could not complete the action — see the console");
        }
      } catch (noticeError) {
        console.error("[bob-navigation-hotkeys] picker gesture notice failed", noticeError);
      }
      return false;
    })
    .finally(() => {
      picker.opening = false;
    });
}

class BulletPropertyPickerKeydownMixin extends FilteredPickerModal {
  handleKeydown(event) {
    if (
      this.stage === "value" &&
      this.relationStage === true &&
      isClosedScopeToggleKeydown(event, this.inputEl)
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (!this.opening && typeof this.toggleRelationStageScope === "function") {
        void this.toggleRelationStageScope();
      }
      return;
    }
    if (
      this.stage === "blockid" &&
      this.blockIdMode === "tie-change" &&
      event &&
      event.key === "Escape" &&
      typeof this.clearPendingBatch === "function"
    ) {
      this.clearPendingBatch();
    }
    if (this.stage === "task-card") {
      this.handleTaskCardKeydown(event);
      return;
    }
    // Ctrl+D stops repeating from the Repeat stage; every other key keeps
    // the generic stage handling (Enter commits, Esc / Ctrl+[ close).
    if (this.stage === "repeat" && typeof this.handleRepeatStageKeydown === "function") {
      if (this.handleRepeatStageKeydown(event) === true) {
        return;
      }
    }
    if (this.stage === "value" && this.taskCardThemeStageRows && typeof this.handleTaskCardThemeKeydown === "function") {
      if (this.handleTaskCardThemeKeydown(event) === true) {
        return;
      }
    }
    if (this.stage === "value" && this.taskCardTagsStageModel && typeof this.handleTaskCardTagsKeydown === "function") {
      if (this.handleTaskCardTagsKeydown(event) === true) {
        return;
      }
    }
    if (this.stage === "value" && this.taskCardDelegateStageState && typeof this.handleTaskCardDelegateKeydown === "function") {
      if (this.handleTaskCardDelegateKeydown(event) === true) {
        return;
      }
    }
    if (this.stage === "relation-label-question") {
      this.handleRelationLabelQuestionKeydown(event);
      return;
    }
    if (this.stage === "relation-label" && this.handleRelationLabelKeydown(event)) {
      return;
    }
    if (this.stage === "value" && this.blockIdMode === "single") {
      try {
        const chord = tieShouldHandleChord(this, event);
        if (chord) {
          event.preventDefault();
          event.stopPropagation();
          if (!this.opening) {
            void handleTieChord(this, chord.to);
          }
          return;
        }
      } catch (_tieChordError) {
        // A chord helper failure never blocks the generic handlers.
      }
      try {
        if (event && event.key === "Escape") {
          tieDisarm(this);
        }
      } catch (_tieDisarmError) {}
    }
    if (this.stage === "schedule-work-log" && isQuickRollKeydown(event)) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat !== true) {
        this.openSelectedItem();
      }
      return;
    }
    if (
      this.stage === "schedule-review"
      || this.stage === "schedule-work-log"
      || this.stage === "lane-release-reason"
      || this.stage === "cancel-reason"
      || this.stage === "skip-stop"
    ) {
      if (
        event
        && event.key === "Escape"
        && event.isComposing !== true
        && event.keyCode !== 229
        && event.ctrlKey !== true
        && event.metaKey !== true
        && event.altKey !== true
      ) {
        try {
          if (pickerLogRecallBackOut(this, event)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        } catch (_error) {}
      }
      if (
        event
        && event.isComposing !== true
        && event.keyCode !== 229
        && isCtrlLeftBracketKeydown(event)
      ) {
        try {
          if (pickerLogRecallBackOut(this, event)) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
        } catch (_error) {}
      }
      try {
        if (typeof offerPickerLogRecallKey === "function" && offerPickerLogRecallKey(this, event)) {
          try {
            refreshScheduleReviewPinnedSlots(this);
          } catch (_error) {}
          return;
        }
      } catch (_error) {}
    }
    // S11: the scheduled stage's LINK band (inline reason tail) sees every
    // key before date rows, Enter, Shift+Enter, Ctrl+Enter, Ctrl+R, and the
    // Ctrl+[ close. It consumes nothing while closed.
    if (this.stage === "value" && this.scheduledReasonLinkHandle) {
      try {
        if (offerPickerScheduledReasonLinkKey(this, event)) {
          return;
        }
      } catch (_error) {}
    }
    // The relation field (⌃↵ from the Links stage): Escape and an empty
    // Backspace return to the list and write nothing (LG3); ↵ commits
    // through the list's openItem path.
    if (this.stage === "relation-label" && event) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        this.restoreRelationList();
        return;
      }
      if (
        event.key === "Backspace" &&
        event.target === this.inputEl &&
        this.inputEl &&
        !String(this.inputEl.value || "")
      ) {
        event.preventDefault();
        event.stopPropagation();
        this.restoreRelationList();
        return;
      }
    }
    // ⌃↵ on the Links stage opens the relation field (or relabels on
    // CURRENT); plain ↵ keeps the list's toggle behavior (LG3, LG4).
    // Claim this key before the scheduled-roll Ctrl+Enter handler.
    if (
      this.relationStage &&
      this.stage === "value" &&
      isRecommendedRollKeydown(event)
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (this.opening) {
        return;
      }
      const item = (this.visibleItems || [])[this.selectedIndex];
      if (!item) {
        return;
      }
      void runPickerLatchedGesture(
        this,
        () => this.chooseRelationTask(item, { withLabel: true }),
        { onError: () => new Notice("Could not open the relation field — see the console") },
      );
      return;
    }
    // ⇧↵ in those stages does nothing: consume it so it cannot fall
    // through to the base Enter handler (LG23).
    if (
      this.relationStage &&
      this.stage === "value" &&
      event &&
      event.key === "Enter" &&
      event.shiftKey === true &&
      event.ctrlKey !== true &&
      event.metaKey !== true &&
      event.altKey !== true
    ) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // `~` anywhere in the Links / Linked-from filter flips the stage in
    // place (LG16). The typed tilde never enters the filter; repeats are
    // consumed without flipping. The relation-label stage and the block-ID
    // prompt are other stages and are not intercepted.
    if (
      this.relationStage &&
      this.stage === "value" &&
      event &&
      event.key === "~" &&
      event.ctrlKey !== true &&
      event.metaKey !== true &&
      event.altKey !== true &&
      event.isComposing !== true &&
      event.keyCode !== 229
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat === true) {
        return;
      }
      if (!this.opening && typeof this.flipRelationStageDirection === "function") {
        this.flipRelationStageDirection();
      }
      return;
    }
    // Ctrl+[ closes from every stage, including a focused date, filter,
    // reason, or Work summary field. Closing discards uncommitted state and
    // writes nothing, exactly as Escape does.
    if (
      event &&
      event.isComposing !== true &&
      event.keyCode !== 229 &&
      isCtrlLeftBracketKeydown(event)
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      return;
    }
    if (this.stage === "schedule-review" && event) {
      if (event.key === "Tab") {
        event.preventDefault();
        event.stopPropagation();
        this.cycleScheduleReviewFocus(event, event.shiftKey === true);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        event.stopPropagation();
        if (this.opening) {
          return;
        }
        void runPickerLatchedGesture(
          this,
          () => this.confirmScheduleReview(),
          { onError: () => new Notice("Could not confirm the schedule review — see the console") },
        );
        return;
      }
      if (
        event.key === "Backspace" &&
        this.scheduleReviewSummaryEl &&
        event.target === this.scheduleReviewSummaryEl &&
        !String(this.scheduleReviewSummaryEl.value || "")
      ) {
        event.preventDefault();
        event.stopPropagation();
        if (this.scheduleReviewReasonEl && typeof this.scheduleReviewReasonEl.focus === "function") {
          this.scheduleReviewReasonEl.focus();
        }
        return;
      }
    }
    if (
      this.hasTaskCard &&
      this.stage !== "task-card" &&
      event &&
      event.key === "Backspace" &&
      event.target === this.inputEl &&
      this.inputEl &&
      !String(this.inputEl.value || "")
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.returnToTaskCard();
      return;
    }
    // Ctrl+Enter (or Cmd+Enter) on `scheduled` takes the recommended roll in
    // both picker stages. Anywhere else it behaves exactly like Enter, as it
    // does today; other stages keep their existing key handling untouched.
    // Counted and link sessions use their batch recommendation through the
    // same gesture.
    if (isRecommendedRollKeydown(event) && this.stage === "value") {
      event.preventDefault();
      event.stopPropagation();
      if (!this.opening) {
        const rollPropertyName =
          this.selectedPropertyItem && this.selectedPropertyItem.property
            ? this.selectedPropertyItem.property.name
            : "";
        if (
          rollPropertyName &&
          this.hasCountedRollBatchForDateProperty(rollPropertyName)
        ) {
          void this.applyCountedRecommendedRoll()
            .then((applied) => {
              if (applied === true) {
                this.close();
              }
            })
            .catch(() => {
              new Notice("Could not apply the recommended roll");
            });
        } else if (
          rollPropertyName &&
          this.hasLinkRollBatchForDateProperty(rollPropertyName)
        ) {
          void this.applyLinkRecommendedRoll()
            .then((applied) => {
              if (applied === true) {
                this.close();
              }
            })
            .catch(() => {
              new Notice("Could not apply the recommended roll");
            });
        } else if (
          rollPropertyName &&
          this.getScheduledRollRecommendation(rollPropertyName)
        ) {
          void this.applyRecommendedRoll()
            .then((applied) => {
              if (applied === true) {
                this.close();
              }
            })
            .catch(() => {
              new Notice("Could not apply the recommended roll");
            });
        } else {
          super.handleKeydown(event);
        }
      }
      return;
    }

    if (
      this.isLocalTaskStage() &&
      !this.isCountedSession() &&
      event.key === "Tab"
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.toggleHighlightedLocalTaskMark();
      return;
    }

    if (
      this.isLocalTaskStage() &&
      event.key === "Enter" &&
      this.getMarkedCount() > 0
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (this.opening) {
        return;
      }

      // Batches commit asynchronously (stale re-read per target, target
      // preparation, and recovery); the modal closes when the outcome
      // resolves true.
      void runPickerLatchedGesture(
        this,
        () => this.commitMarkedDependencies(),
        { onError: () => new Notice("Could not save the marked dependencies — see the console") },
      );
      return;
    }

    if (this.stage === "value" && isCtrlKey(event, "r")) {
      if (this.isLinkSession()) {
        // Link sessions keep no pinned roll row: re-roll the batch so the
        // stage-two footer preview stays in sync.
        if (this.rerollLinkRollBatch()) {
          this.applyOptions({
            footerHints: getBulletPropertyStageTwoHints(
              Boolean(
                this.items.some((item) => item && item.priorityRoll),
              ),
              this.selectedPropertyItem
                ? this.getRollPreviewForDateProperty(
                    this.selectedPropertyItem.property.name,
                  )
                : null,
              { skipReason: this.isScheduledValueStage() },
            ),
          });
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      } else if (this.isCountedSession()) {
        let rerolled = false;
        if (this.rerollCountedRollBatch()) {
          this.applyOptions({
            footerHints: getBulletPropertyStageTwoHints(
              Boolean(
                this.items.some((item) => item && item.priorityRoll),
              ),
              this.selectedPropertyItem
                ? this.getRollPreviewForDateProperty(
                    this.selectedPropertyItem.property.name,
                  )
                : null,
              { skipReason: this.isScheduledValueStage() },
            ),
          });
          rerolled = true;
        }
        if (this.rerollPriorityDateSuggestion()) {
          rerolled = true;
        }
        if (rerolled) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      } else if (this.rerollPriorityDateSuggestion()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }

    if (
      this.isScheduledValueStage() &&
      event &&
      event.key === "Enter" &&
      event.shiftKey === true &&
      event.ctrlKey !== true &&
      event.metaKey !== true &&
      event.altKey !== true
    ) {
      event.preventDefault();
      event.stopPropagation();
      if (this.opening) {
        return;
      }
      const item = this.visibleItems[this.selectedIndex];
      if (!item) {
        return;
      }
      void runPickerLatchedGesture(
        this,
        () => this.commitScheduledDateItem(item, { skipReason: true }),
        { onError: () => new Notice("Could not save the scheduled date — see the console") },
      );
      return;
    }

    super.handleKeydown(event);
  }

  async deletePropertyItem(item) {
    if (!item || item.kind !== "property") {
      return false;
    }

    const propertyName = item.property.name;
    if (!item.defined) {
      new Notice(
        item.target.kind === "project-inline"
          ? `${propertyName} is not set on this project`
          : `${propertyName} is not set on this bullet`,
      );
      return false;
    }
    // Project scheduling keeps the inline field plus resident side effects.
    if (
      !this.isLinkSession() &&
      !this.isCountedSession() &&
      item.target &&
      item.target.kind === "project-inline"
    ) {
      const direct = await this.plugin.deleteProjectNoteScheduledValue(
        this.editor,
        this.cursor,
        this.filePath,
        this.lineText,
        item.currentValue,
        { settleNav: true },
      );
      if (!direct || direct.deleted !== true) {
        if (direct && direct.line) {
          this.lineText = direct.line;
          this.bulletSubtitle = truncateBulletPropertySubtitle(direct.line);
          this.refreshPropertyItems();
        }
        return false;
      }
      return true;
    }

    const action = { label: `clear ${propertyName}` };
    const write = async () => {
      const result = await (this.isLinkSession()
        ? this.plugin.deleteLinkPickerPropertyValue(this, item)
        : this.isCountedSession()
          ? this.plugin.deleteCountedBulletPropertyValue(
              this.editor,
              this.cursor,
              this.filePath,
              this.taskSession,
              propertyName,
              { settleNav: true },
            )
          : item.target.kind === "project-inline"
            ? await this.plugin.deleteProjectNoteScheduledValue(
                this.editor,
                this.cursor,
                this.filePath,
                this.lineText,
                item.currentValue,
                { settleNav: true },
              )
            : this.plugin.deleteBulletPropertyValue(
                this.editor,
                this.cursor,
                propertyName,
                {
                  settleNav: true,
                  filePath: this.filePath,
                  expectedLine: this.lineText,
                },
              ));
      if (!result || result.deleted !== true) {
        if (result && result.line) {
          this.lineText = result.line;
          this.bulletSubtitle = truncateBulletPropertySubtitle(result.line);
          this.refreshPropertyItems();
        }
        return false;
      }

      return true;
    };
    if (typeof this.runInboxRoutedCommit === "function") {
      return await this.runInboxRoutedCommit(action, write);
    }
    return await write();
  }

  describeInboxRouteSelectedValueAction(item) {
    try {
      const selected = this.selectedPropertyItem;
      if (!selected) {
        return { label: "apply" };
      }
      if (selected.kind === "refresh-interval") {
        const days =
          (item && (item.refreshDays ?? item.value)) || selected.days || "";
        return { label: days ? `review every ${days}d` : "review every" };
      }
      const propertyName =
        (selected.property && selected.property.name) || "property";
      if (selected.property && selected.property.values === "priority") {
        const level =
          (item && (item.label || item.value)) ||
          (item && item.priorityLevel && item.priorityLevel.label) ||
          "";
        return { label: level ? `set ${level}` : `set ${propertyName}` };
      }
      if (propertyName === "scheduled" || propertyName === "scheduledDate") {
        const date = (item && (item.value || item.label)) || "";
        return { label: date ? `schedule ${date}` : "schedule" };
      }
      const value = (item && (item.value ?? item.label)) || "";
      return {
        label: value ? `set ${propertyName} ${value}` : `set ${propertyName}`,
      };
    } catch (error) {
      return { label: "apply" };
    }
  }

  async applySelectedValue(item, options = {}) {
    if (!this.selectedPropertyItem || !item) {
      return false;
    }

    // Project scheduling keeps the inline field plus resident side effects.
    const selectedTarget =
      this.selectedPropertyItem && this.selectedPropertyItem.target;
    if (
      !this.isLinkSession() &&
      !this.isCountedSession() &&
      selectedTarget &&
      selectedTarget.kind === "project-inline"
    ) {
      if (this.selectedPropertyItem.kind === "refresh-interval") {
        return await this.plugin.applyRefreshIntervalFromPicker(this, item, options);
      }
      const schedulingWorkLogDirect =
        options.schedulingWorkLog || options.workLog || null;
      const writeNow = this.fixedWorkLogNow instanceof Date
        ? this.fixedWorkLogNow
        : new Date();
      const explicitStamp =
        options.stampText ||
        (options.scheduleLog && options.scheduleLog.stamp) ||
        (schedulingWorkLogDirect && schedulingWorkLogDirect.stampText);
      const stampText = explicitStamp || formatTaskLogStamp(writeNow);
      const writeSchedulingWorkLog =
        schedulingWorkLogDirect && schedulingWorkLogDirect.summary
          ? { ...schedulingWorkLogDirect, stampText }
          : schedulingWorkLogDirect;
      const scheduleLog = options.scheduleLog
        ? { ...options.scheduleLog, stamp: stampText }
        : null;
      if (this.selectedPropertyItem.property.values === "priority") {
        return await this.plugin.setBulletPriorityValue(
          this.editor,
          this.cursor,
          this.filePath,
          this.lineText,
          this.selectedPropertyItem.property,
          item.priorityLevel,
          {
            settleNav: true,
            propertyContext: this.propertyContext,
            baseDate: this.valueBaseDate,
            now: writeNow,
            stampText,
            random: this.priorityRandom,
            schedulingWorkLog: writeSchedulingWorkLog,
            precomputedRoll: options.precomputedRoll,
          },
        );
      }
      return await this.plugin.setProjectNoteScheduledValue(
        this.editor,
        this.cursor,
        this.filePath,
        this.lineText,
        this.selectedPropertyItem.currentValue,
        item.value,
        {
          settleNav: true,
          now: writeNow,
          stampText,
          scheduleLog,
          schedulingWorkLog: writeSchedulingWorkLog,
        },
      );
    }

    if (this.selectedPropertyItem.kind === "refresh-interval") {
      const refreshAction = this.describeInboxRouteSelectedValueAction(item);
      const refreshWrite = async () =>
        await this.plugin.applyRefreshIntervalFromPicker(this, item, options);
      if (typeof this.runInboxRoutedCommit === "function") {
        return await this.runInboxRoutedCommit(refreshAction, refreshWrite);
      }
      return await refreshWrite();
    }

    const schedulingWorkLog =
      options.schedulingWorkLog || options.workLog || null;

    if (this.isLinkSession()) {
      return await this.plugin.applyLinkPickerPropertyValue(
        this,
        item,
        {
          ...options,
          settleNav: true,
          schedulingWorkLog,
        },
      );
    }

    const selectedAction = this.describeInboxRouteSelectedValueAction(item);
    const selectedWrite = async () => {
      // Work Log clock sampled here, inside the eventual write callback
      // (after any inbox route wait). One shared stamp per gesture; explicit
      // stampText (tests) wins.
      let writeSchedulingWorkLog = schedulingWorkLog;
      const writeNow = this.fixedWorkLogNow instanceof Date
        ? this.fixedWorkLogNow
        : new Date();
      const explicitStamp =
        options.stampText ||
        (options.scheduleLog && options.scheduleLog.stamp) ||
        (writeSchedulingWorkLog && writeSchedulingWorkLog.stampText);
      const stampText = explicitStamp || formatTaskLogStamp(writeNow);
      if (writeSchedulingWorkLog && typeof writeSchedulingWorkLog.summary === "string" && writeSchedulingWorkLog.summary.trim()) {
        writeSchedulingWorkLog = {
          summary: writeSchedulingWorkLog.summary,
          stampText,
        };
      }
      const scheduleLog = options.scheduleLog
        ? { ...options.scheduleLog, stamp: stampText }
        : null;
      if (this.isCountedSession()) {
        if (this.selectedPropertyItem.property.values === "priority") {
          return await this.plugin.setCountedBulletPriorityValue(
            this.editor,
            this.cursor,
            this.filePath,
            this.taskSession,
            this.selectedPropertyItem.property,
            item.priorityLevel,
            {
              settleNav: true,
              now: writeNow,
              stampText,
              baseDate: this.valueBaseDate,
              random: this.priorityRandom,
              schedulingWorkLog: writeSchedulingWorkLog,
              precomputedRollByLine: options.precomputedRollByLine,
              precomputedScheduledValueByLine:
                options.precomputedScheduledValueByLine,
              rollByLine: options.rollByLine,
              scheduledValueByLine: options.scheduledValueByLine,
            },
          );
        }
        return await this.plugin.setCountedBulletPropertyValue(
          this.editor,
          this.cursor,
          this.filePath,
          this.taskSession,
          this.selectedPropertyItem.property.name,
          item.value,
          {
            settleNav: true,
            now: writeNow,
            stampText,
            scheduleLog,
            schedulingWorkLog: writeSchedulingWorkLog,
          },
        );
      }

      if (this.selectedPropertyItem.property.values === "priority") {
        return await this.plugin.setBulletPriorityValue(
          this.editor,
          this.cursor,
          this.filePath,
          this.lineText,
          this.selectedPropertyItem.property,
          item.priorityLevel,
          {
            settleNav: true,
            propertyContext: this.propertyContext,
            baseDate: this.valueBaseDate,
            now: writeNow,
            stampText,
            random: this.priorityRandom,
            schedulingWorkLog: writeSchedulingWorkLog,
            precomputedRoll: options.precomputedRoll,
          },
        );
      }

      if (this.selectedPropertyItem.target.kind === "project-inline") {
        return await this.plugin.setProjectNoteScheduledValue(
          this.editor,
          this.cursor,
          this.filePath,
          this.lineText,
          this.selectedPropertyItem.currentValue,
          item.value,
          {
            settleNav: true,
            now: writeNow,
            stampText,
            scheduleLog,
            schedulingWorkLog: writeSchedulingWorkLog,
          },
        );
      }

      return await this.plugin.setBulletPropertyValue(
        this.editor,
        this.cursor,
        this.selectedPropertyItem.property.name,
        item.value,
        {
          settleNav: true,
          filePath: this.filePath,
          expectedLine: this.lineText,
          now: writeNow,
          stampText,
          scheduleLog,
          schedulingWorkLog: writeSchedulingWorkLog,
        },
      );
    };
    if (typeof this.runInboxRoutedCommit === "function") {
      return await this.runInboxRoutedCommit(selectedAction, selectedWrite);
    }
    return await selectedWrite();
  }
}
