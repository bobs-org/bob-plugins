class BobNavigationHotkeysLaneReviewMixin {

  async toggleTaskLaneOnLinks(cm, cursor, content, options = {}) {
    const discovery =
      options.linkDiscovery ||
      discoverLinkPickerTargets(
        content,
        cursor.line,
        options.countExplicit ? options.additionalTaskCount : 0,
      );
    if (!discovery.valid) {
      new Notice(
        discovery.notLink
          ? "Cursor is not on a task or Task Link"
          : discovery.error,
      );
      return false;
    }
    const activeView = this.getActiveMarkdownView();
    if (!activeView || activeView.editor !== cm || !activeView.file) {
      new Notice("No active markdown note");
      return false;
    }
    const resolution = await this.resolveLinkPickerTargets(
      activeView.file.path,
      discovery,
    );
    if (resolution.error) {
      new Notice(resolution.error);
      return false;
    }
    if (
      cm &&
      typeof cm.getValue === "function" &&
      String(cm.getValue() || "") !== content
    ) {
      new Notice("Current note changed; no tasks were updated");
      return false;
    }
    const laneBudgets = readLaneBudgets(this.app);
    let groups = groupLinkPickerTargetsByNote(resolution.targets);
    if (groups.length === 0) {
      new Notice("Could not update task; no tasks were updated");
      return false;
    }
    // Probe the mode across all groups: commit when any target is Ready.
    let probeMode = "release";
    for (const group of groups) {
      const probe = planTaskLaneBatch(group.content, group.session, {});
      if (!probe.valid) {
        new Notice("A linked note changed; no tasks were updated");
        return false;
      }
      if (probe.mode === "commit") {
        probeMode = "commit";
      }
    }
    void probeMode;
    let summary = "";
    // A release with an In Progress target asks once for an optional summary.
    let needsReason = false;
    const releasedPaths = [];
    const releasedSubjects = [];
    for (const group of groups) {
      const probe = planTaskLaneBatch(group.content, group.session, {});
      if (
        probe.valid &&
        probe.mode === "release" &&
        probe.released.some((entry) => entry.fromStatus === "/")
      ) {
        needsReason = true;
        releasedPaths.push(group.path);
        for (const entry of probe.released) {
          releasedSubjects.push({ path: group.path, line: entry.line, blockId: entry.blockId });
        }
      }
    }
    if (needsReason) {
      const answer = await this.requestLaneReleaseSummary(options, {
        sourcePath: proseSharedSourcePath(releasedPaths),
        subjects: releasedSubjects,
      });
      if (answer.cancelled) {
        return false;
      }
      summary = answer.summary;
      // A sibling named by the prompt's `((` is not a stale note (T11).
      groups = await navGroupsAfterPrompt(groups, (group) => this.readLinkPickerNoteContent(group.path, group.file));
    }
    // Work Log clock: sample once after awaited input settles, before
    // planning writes. Explicit stampText wins for tests; one stamp per
    // gesture across all notes.
    const commitNow =
      options.now instanceof Date
        ? options.now
        : options.workLogNow instanceof Date
          ? options.workLogNow
          : new Date();
    const stampText = options.stampText || formatTaskLogStamp(commitNow);
    const planned = [];
    for (const group of groups) {
      const plan = planTaskLaneBatch(group.content, group.session, {
        summary,
        stampText,
        now: commitNow,
        stampLine: this.getFreshnessStampLine(),
        freshDateText: this.getFreshnessDateText(),
      });
      if (!plan.valid) {
        new Notice(
          plan.stale
            ? "A linked note changed; no tasks were updated"
            : plan.error,
        );
        return false;
      }
      planned.push({ group, plan });
    }
    // Collect prune targets for releases.
    const pruneTargets = [];
    for (const { group, plan } of planned) {
      if (plan.mode !== "release") {
        continue;
      }
      for (const entry of plan.released) {
        if (entry.blockId) {
          pruneTargets.push(
            Object.freeze({ path: group.path, blockId: entry.blockId }),
          );
        }
      }
    }
    // Alt+N from a Snoozed row consumes the row even when the lane plan
    // commits: the user acted on the wake itself, so the row and its subtree
    // go through the composed daily cleanup in either mode.
    const snoozedRowBlockId =
      options && typeof options.snoozedRowBlockId === "string"
        ? options.snoozedRowBlockId
        : null;
    if (snoozedRowBlockId) {
      for (const { group } of planned) {
        if (!group || !group.path) {
          continue;
        }
        const known = pruneTargets.some(
          (target) =>
            target.path === group.path &&
            target.blockId === snoozedRowBlockId,
        );
        if (!known) {
          pruneTargets.push(
            Object.freeze({ path: group.path, blockId: snoozedRowBlockId }),
          );
        }
      }
    }
    let pomodoroSnapshot = null;
    let dailyCleanupPlan = null;
    let foldedDailyPath = null;
    if (pruneTargets.length > 0) {
      const sourcePaths = planned.map(({ group }) => group.path);
      pomodoroSnapshot = await this.readDeferredPomodoroSnapshot(this.app, {
        sourcePath: sourcePaths.length === 1 ? sourcePaths[0] : "",
        sourceContent: planned.length === 1 ? planned[0].plan.content : "",
        today: new Date(),
      });
      if (pomodoroSnapshot) {
        const folded = planned.find(
          ({ group }) => group.path === pomodoroSnapshot.dailyPath,
        );
        const dailyBase = folded
          ? folded.plan.content
          : pomodoroSnapshot.content;
        if (dailyBase !== null) {
          dailyCleanupPlan = planDeferredPomodoroLinkCleanup(
            dailyBase,
            pruneTargets,
            {
              dailyPath: pomodoroSnapshot.dailyPath,
              noteIndex: pomodoroSnapshot.noteIndex,
            },
          );
          if (folded && dailyCleanupPlan.changed) {
            foldedDailyPath = folded.group.path;
          }
        }
      }
    }
    const commit = await this.commitLinkPickerNoteWrites(planned, {
      pomodoroSnapshot,
      dailyCleanupPlan,
      foldedDailyPath,
      settleNav: true,
      settleToday: options.dateText || this.laneReleaseDateText({}),
    });
    if (!commit.ok) {
      new Notice("A linked note changed; no tasks were updated");
      return false;
    }
    let changedTaskCount = 0;
    let workLogWrittenCount = 0;
    let blockedSkipped = 0;
    let releasedNextCount = 0;
    let releasedPendingCount = 0;
    let mode = "commit";
    for (const { plan } of planned) {
      changedTaskCount += plan.changedTaskCount;
      workLogWrittenCount += Number(plan.workLogWrittenCount) || 0;
      blockedSkipped += plan.blockedSkipped;
      if (plan.mode === "release") {
        mode = "release";
      }
      for (const entry of plan.released || []) {
        if (entry.fromStatus === "*") {
          releasedNextCount += 1;
        } else if (entry.fromStatus === "/") {
          releasedPendingCount += 1;
        }
      }
    }
    if (summary && workLogWrittenCount > 0) {
      const recall = getNavigationLogRecallApi(this.app);
      if (recall) recall.noteUsed("work", summary);
    }
    const removedPomodoroLinkCount =
      dailyCleanupPlan && dailyCleanupPlan.changed && !commit.pomodoroPruneFailed
        ? dailyCleanupPlan.removedLinkCount
        : 0;
    if (commit.pomodoroPruneFailed) {
      new Notice("Lane updated; Pomodoro links not removed");
    }
    new Notice(
      buildLaneToggleNotice({
        mode,
        changedTaskCount,
        blockedSkipped,
        unlinkedFromToday: removedPomodoroLinkCount,
        releasedNextCount,
        releasedPendingCount,
        laneBudgets,
      }),
    );
    return true;
  }

  // Apply the picker's pinned lane row. Task sessions (single and counted)
  // write through the open editor; link sessions write through the
  // cross-note path with the same preimage guards as the Alt+N command.
  // `options.summary`/`options.dateText` carry the reason-stage input; when
  // a release needs a reason and no summary was supplied, the caller routes
  // through the reason stage instead of calling this directly.
  // Ledger-tools freshness namespace, or a "Bob Ledger Tools api v3
  // required" Notice and null. Placement lives in ledger-tools (see the
  // freshness-review section above `openMarkdownFileWithLeafReuse`): a
  // missing api only skips the stamp, it never misplaces one.
  requireFreshnessApi() {
    const api = getReviewFreshnessApi(this.app);
    if (!api) {
      new Notice(REVIEW_FRESHNESS_API_REQUIRED_NOTICE);
    }
    return api;
  }

  readFreshnessQueue(api) {
    try {
      const queue =
        api && typeof api.queue === "function" ? api.queue() : [];
      if (!Array.isArray(queue)) {
        return [];
      }
      const legacyReferenceProvider =
        Number(api && api.version) <= 10;
      return queue.map((entry) =>
        legacyReferenceProvider &&
        entry &&
        String(entry.tier || "").toLowerCase() === "references"
          ? { ...entry, legacyReferenceTier: true }
          : entry,
      );
    } catch (error) {
      return [];
    }
  }

  readFreshnessCounts(api) {
    try {
      if (api && typeof api.counts === "function") {
        const counts = api.counts();
        if (counts && typeof counts === "object") {
          return counts;
        }
      }
    } catch (error) {
      // Fall through to the zero counts below.
    }
    return {
      due: 0,
      new: 0,
      resurfaced: 0,
      stale: 0,
      fresh: 0,
      refreshedToday: 0,
      budget: null,
      budgetMet: false,
    };
  }

  // Cursor context for jump positioning: the active note path, the 1-based
  // line, and the line text. Null when there is no active editor.
  getReviewJumpCursor() {
    try {
      const activeView = this.getActiveMarkdownView();
      const editor = activeView && activeView.editor;
      if (
        !editor ||
        typeof editor.getValue !== "function" ||
        typeof editor.getCursor !== "function" ||
        !activeView.file
      ) {
        return null;
      }
      const cursor = getEditorCursor(editor);
      const lineText = cursor ? getEditorLine(editor, cursor.line) : null;
      if (!cursor || lineText === null) {
        return null;
      }
      return {
        path: activeView.file.path,
        line: cursor.line + 1,
        text: String(lineText),
      };
    } catch (error) {
      return null;
    }
  }

  // Alt+F (advance false) / Ctrl+Alt+F (advance true): stamp the cursor
  // task, or a dedicated Task Link's target, plus the next N tasks when
  // counted, and change nothing else. Targets are discovered like Alt+N's;
  // the write goes through `api.freshness.stampLine` only (see the
  // freshness-review section above `openMarkdownFileWithLeafReuse`).
  // Single-note targets write through the editor transaction; cross-note
  // targets write through the Alt+N plan with the preimage check and
  // rollback. With `advance`, jump to the next due task afterwards,
  // skipping every key just stamped.
  async refreshTaskFreshness(cm, options = {}) {
    // While an answer is in flight or settling, Alt+F / Ctrl+Alt+F are
    // swallowed silently with no write.
    if (this.reviewWalkBusy() || this.rottenKeepPromptPending) {
      return false;
    }
    const advance = options.advance === true;
    const cursor = getEditorCursor(cm);
    if (!cursor) {
      new Notice("No active markdown editor");
      return false;
    }
    const lineText = getEditorLine(cm, cursor.line);
    if (lineText === null) {
      new Notice("No active markdown editor");
      return false;
    }
    const content =
      cm && typeof cm.getValue === "function"
        ? String(cm.getValue() || "")
        : "";
    if (isPomodoroFreshnessLedgerEntry(content, cursor.line)) {
      new Notice("Pomodoro ledger row · not reviewed");
      return false;
    }
    let countExplicit = options.countExplicit === true;
    let additionalTaskCount = Math.max(
      0,
      Math.floor(numericOrDefault(options.additionalTaskCount, 0)),
    );
    if (!countExplicit) {
      const view = this.getActiveMarkdownView();
      const editorForVim = view && view.editor === cm ? view.editor : cm;
      if (this.isVimNormalModeEditor(editorForVim, view)) {
        const vimCm = this.resolveVimCodeMirror(editorForVim, view);
        const pending = getPendingVimRepeat(vimCm);
        if (pending.explicit) {
          countExplicit = true;
          additionalTaskCount = Math.max(
            0,
            Math.floor(numericOrDefault(pending.repeat, 0)),
          );
          resetPendingVimInputState(vimCm, "review-freshness-refresh");
        }
      }
    }
    if (typeof this.navReqRefuseAtCursor === "function" && this.navReqRefuseAtCursor(cm, content, cursor.line)) {
      return false;
    }
    const isTask = isObsidianTaskAtLine(content, cursor.line);
    const isLink = Boolean(parseLinkPickerTaskLink(lineText));
    if (!advance && !isTask && !isLink) {
      const bank = typeof getBankFlagApi === "function" ? getBankFlagApi(this.app) : null;
      if (bank && typeof bank.claimRowFlag === "function") {
        try {
          const view = typeof this.getActiveMarkdownView === "function"
            ? this.getActiveMarkdownView()
            : null;
          if (bank.claimRowFlag(cm, view) === true) {
            return true;
          }
        } catch (_error) {
          // Fall through to the normal freshness / non-task notice path.
        }
      }
    }
    const api = this.requireFreshnessApi();
    if (!api) {
      return false;
    }
    // Explicit keeps always go through `keepLine` when the namespace can
    // count (`docs/freshness.md` §2a) — including uncounted ones, so the
    // streak is preserved rather than reset. A v5 namespace missing
    // `keepLine` fails without writing; only pre-v5 namespaces fall back
    // to the old uncounted stamper. A single exact, due, at-limit target
    // opens the decision card instead of stamping; counted and Task Link
    // sessions skip those targets (see `refreshTaskFreshnessOnTasks`).
    if (!freshnessSupportsKeeps(api) && Number(api.version) >= 5) {
      new Notice(REVIEW_FRESHNESS_KEEP_REQUIRED_NOTICE);
      return false;
    }
    const dateText = this.laneReleaseDateText(options);
    const keepSupported = freshnessSupportsKeeps(api);
    const stamper = keepSupported
      ? (line, date, decision) =>
          String(
            api.keepLine(line, date, {
              counted: Boolean(decision && decision.counted),
            }) ?? line,
          )
      : (line) => {
          try {
            if (api && typeof api.stampLine === "function") {
              return String(api.stampLine(line, dateText) ?? line);
            }
          } catch (error) {
            // A failed stamp leaves the line unchanged below.
          }
          return String(line);
        };
    if (isTask) {
      return await this.refreshTaskFreshnessOnTasks(cm, cursor, content, {
        countExplicit,
        additionalTaskCount,
        stamper,
        dateText,
        advance,
        summary: options.summary,
        keepReason: options.keepReason,
        now: options.now,
        workLogStampText: options.workLogStampText,
        stampText: options.stampText,
      });
    }
    if (isLink) {
      return await this.refreshTaskFreshnessOnLinks(cm, cursor, content, {
        countExplicit,
        additionalTaskCount,
        stamper,
        dateText,
        advance,
        summary: options.summary,
        keepReason: options.keepReason,
        now: options.now,
        workLogStampText: options.workLogStampText,
        stampText: options.stampText,
        linkDiscovery: options.linkDiscovery || null,
      });
    }
    new Notice("Cursor is not on a task or Task Link");
    return false;
  }

  async requestFreshnessRefreshAnswers(options = {}) {
    const keepMode = Boolean(options.keep);
    const batchMode = Array.isArray(options.keepTargets);
    const answer = (value, extra = {}) => ({
      cancelled: false,
      failed: false,
      summary: batchMode
        ? String((value && value.summary) || "")
        : keepMode ? "" : String(value || ""),
      keepReason: batchMode
        ? String((value && value.keepReason) || "")
        : keepMode ? String(value || "") : "",
      ...extra,
    });
    const supplied = keepMode ? options.keepReason : options.summary;
    if (batchMode) {
      const needsWork = options.showWorkField === true;
      const hasSummary = typeof options.summary === "string";
      const hasKeepReason = typeof options.keepReason === "string";
      if ((!needsWork || hasSummary) &&
        (options.keepTargets.length === 0 || hasKeepReason)) {
        return answer({
          summary: hasSummary ? options.summary : "",
          keepReason: hasKeepReason ? options.keepReason : "",
        });
      }
    } else if (typeof supplied === "string") {
      return answer(supplied);
    }
    if (typeof FreshnessRefreshSummaryModal !== "function") {
      return answer("", { failed: true });
    }
    const keepPrompt = keepMode || (batchMode && options.keepTargets.length > 0);
    if (keepPrompt) this.rottenKeepPromptPending = true;
    return await new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) {
          return;
        }
        settled = true;
        if (keepPrompt) this.rottenKeepPromptPending = false;
        resolve(result);
      };
      let modal;
      try {
        modal = new FreshnessRefreshSummaryModal(this.app, {
          dateText: options.dateText,
          now: options.now,
          keep: options.keep,
          keepTargets: batchMode ? options.keepTargets : undefined,
          sourcePath: typeof options.sourcePath === "string" ? options.sourcePath : undefined,
          showWorkField: options.showWorkField,
          totalCount: options.totalCount,
          eligibleCount: options.eligibleCount,
          onDone: (result) => {
            if (result === null) {
              finish(answer("", { cancelled: true }));
            } else {
              finish(answer(result));
            }
          },
        });
        if (!modal || typeof modal.open !== "function") {
          finish(answer("", { failed: true }));
          return;
        }
        modal.open();
      } catch (error) {
        if (modal) {
          modal.onDone = null;
          try {
            if (typeof modal.close === "function") {
              modal.close();
            }
          } catch (closeError) {
            // The prompt failure still refuses the refresh below.
          }
        }
        finish(answer("", { failed: true }));
      }
    });
  }

  async refreshTaskFreshnessOnTasks(cm, cursor, content, options = {}) {
    const session = discoverCountedObsidianTaskTargets(
      content,
      cursor.line,
      options.countExplicit ? options.additionalTaskCount : 0,
    );
    if (!session.valid) {
      new Notice(session.error);
      return false;
    }
    if (typeof this.navReqRefuseTargets === "function" && this.navReqRefuseTargets(content, session.targets)) {
      return false;
    }
    const contentLines = splitMarkdownContent(content).lines;
    const safeTargets = session.targets.filter(
      (target) => !isPomodoroFreshnessLedgerEntry(content, target.line),
    );
    if (safeTargets.length === 0) {
      new Notice("Pomodoro ledger rows are not freshness targets");
      return false;
    }
    const api = getReviewFreshnessApi(this.app);
    if (!api) {
      new Notice(REVIEW_FRESHNESS_API_REQUIRED_NOTICE);
      return false;
    }
    const activeView = this.getActiveMarkdownView();
    const filePath =
      activeView && activeView.file ? activeView.file.path : null;
    const queueBefore = this.readFreshnessQueue(api);
    const countsBefore = this.readFreshnessCounts(api);
    // Resolve every target exactly against the pre-write queue: only an
    // exact due row on its rung's tier counts (`docs/freshness.md` §2a).
    // Every other explicit keep still goes through `keepLine` uncounted so
    // the streak is preserved, never reset. Early and Today-linked lane
    // keeps stamp quietly with an "early · not counted" notice: no
    // prompt and no Rotten Log entry (`early_keeps = quiet`).
    const localDayBefore = this.laneReleaseDateText();
    const singleKeep = options.countExplicit !== true && safeTargets.length === 1;
    const keepsSupported = freshnessSupportsKeeps(api);
    const decayPolicy = this.readFreshnessDecayPolicy(api);
    const prioritySnapshot = keepsSupported
      ? this.loadFreshnessDecayPrioritySnapshot()
      : null;
    const priorityProperty = prioritySnapshot && prioritySnapshot.property
      ? prioritySnapshot.property
      : null;
    let cardFallback = false;
    const resolved = deduplicateFreshStampTargets(
      safeTargets.map((target) => ({
        path: filePath,
        line: target.line,
        rawLine: target.rawLine,
      })),
    ).map((target) => {
      const raw = String(contentLines[target.line] || "");
      const match = matchFreshStampExactEntry(queueBefore, {
        path: target.path,
        line: target.line,
        raw,
      });
      const isToday = match.ok === true ? freshnessTargetIsToday(api, match.entry) : false;
      const keep = keepsSupported
        ? classifyRottenKeepTarget({ match, raw, stamper: options.stamper, dateText: options.dateText, isToday, priorityProperty })
        : { counted: false, keepsBefore: parseKeepsCount(raw), keepsAfter: parseKeepsCount(raw), rung: null };
      const status = getObsidianTaskCheckboxStatus(raw);
      const laneRow = status === "/" || status === "*";
      return Object.freeze({
        keep,
        isToday,
        laneRow,
        rung: keep.counted === true ? keep.rung : null,
        target: Object.freeze({
          line: target.line,
          path: target.path,
          raw,
          counted: singleKeep ? keep.counted === true : keepsSupported ? keep.counted === true : match.ok,
        }),
        match,
      });
    });
    if (options.countExplicit !== true && resolved.length === 1) {
      const cursorRef = {
        path: filePath,
        line: cursor.line + 1,
        text: String(contentLines[cursor.line] || ""),
      };
      const checklist = matchReviewChecklistCursor(queueBefore, cursorRef);
      if (checklist) {
        // The checklist completion holds the gesture lock, like the claim.
        this.takeReviewWalkLock(REVIEW_GESTURE_LOCK_MS);
        let completed = false;
        try {
          completed = await this.completeReviewChecklistRow(cm, {
            api,
            queueBefore,
            entry: checklist,
            filePath,
            dateText: options.dateText,
            advance: options.advance === true,
          });
          return completed;
        } finally {
          this.settleReviewWalkLock(completed === true);
        }
      }
      if (
        reviewLineChecklistKind(contentLines[cursor.line]) &&
        !reviewFreshnessSupportsChecklistTiers(api)
      ) {
        new Notice(REVIEW_CHECKLIST_UPDATE_LEDGER_NOTICE);
        return false;
      }
      // RECURRING landing (ctrl_alt_f=refuse): a single uncounted target
      // matching a live recurring queue row writes nothing, shows the
      // recurring-tier notice, and stays. Counted/Task Link batches,
      // non-landing recurring rows, and pre-v9 namespaces keep the
      // existing refusal path below.
      const recurring = matchReviewRecurringCursor(queueBefore, cursorRef);
      if (recurring && reviewFreshnessSupportsRecurringTier(api)) {
        new Notice(REVIEW_RECURRING_TIER_NOTICE);
        return false;
      }
    }
    // Single source-task trigger: one requested target outside a counted
    // session, exact eligible with a due choice, opens the card and writes
    // nothing. A press moving below-limit to limit simply stamps; the next
    // due press asks. Lane rows count and log until the rung-aware card
    // ships: no card for them while `freshnessDecayLaneCardAvailable`
    // is false.
    if (
      freshnessSupportsDecayDecisions(api) &&
      options.countExplicit !== true &&
      resolved.length === 1 &&
      resolved[0].match.ok === true &&
      isFreshnessDecayDecisionEntry(resolved[0].match.entry) &&
      freshnessDecayDecisionSkipsLane(resolved[0].match.entry.lane)
    ) {
      const opened = await this.maybeOpenFreshnessDecayCard(
        cm,
        cursor,
        content,
        filePath,
        resolved[0],
        queueBefore,
        {
          dateText: options.dateText,
          advance: options.advance === true,
        },
      );
      if (opened) {
        return true;
      }
      // An unavailable card uses the same reason prompt and combined write.
      cardFallback = true;
    }
    // Batch path: counted sessions skip exact at-limit targets without
    // changing fresh/count; skipped tasks stay due for the walk later.
    // Older freshness namespaces fall back to counting every target.
    // PRE/POST checklist rows skip too — they close by completion, never
    // by a stamp.
    const checklistPart = partitionFreshStampChecklistSkips(
      resolved,
      queueBefore,
    );
    const partition = partitionFreshStampDecisionSkips(checklistPart.stamp, {
      enabled: !cardFallback && freshnessSupportsDecayDecisions(api),
    });
    const keepTargets = partition.stamp;
    const skipTail =
      formatFreshStampSkipTail(partition.skipped.length) +
      formatFreshStampChecklistSkipTail(checklistPart.skipped.length);
    if (
      keepTargets.length === 0 &&
      (partition.skipped.length > 0 || checklistPart.skipped.length > 0)
    ) {
      if (partition.skipped.length > 0) {
        new Notice(
          formatFreshStampSkippedNotice(partition.skipped.length) +
            formatFreshStampChecklistSkipTail(checklistPart.skipped.length),
        );
      } else {
        new Notice(
          formatFreshStampChecklistSkippedNotice(checklistPart.skipped.length),
        );
      }
      return true;
    }
    for (const target of keepTargets) {
      const check = classifyFreshStampTarget(target.raw);
      if (!check.ok) {
        new Notice(freshStampRefusalNotice(check.refusal));
        return false;
      }
    }
    // Only counted keeps prompt: counted Ready/P-level keeps log with
    // their rung tail, and counted due lane keeps log too. Early,
    // same-day, and otherwise uncounted lane rows stamp quietly below
    // with no prompt and no entry.
    const rottenTargets = resolved
      .filter((item) => item.keep.counted === true && !item.laneRow &&
        keepTargets.some((target) => target.line === item.target.line))
      .map((item) => ({
        ...item,
        history: readRottenLog(content, item.target.line),
      }));
    const laneTargets = resolved
      .filter((item) => item.keep.counted === true && item.laneRow &&
        keepTargets.some((target) => target.line === item.target.line))
      .map((item) => ({
        raw: item.target.raw,
        entry: item.match.entry,
        keep: item.keep,
        rung: item.keep.rung,
        history: readRottenLog(content, item.target.line),
        target: item.target,
      }));
    const promptPlan = planFreshnessRefreshPrompt({
      singleKeep,
      rottenTargets: rottenTargets.map((item) => ({
        raw: item.target.raw,
        entry: item.match.entry,
        keep: item.keep,
        rung: item.keep.rung,
        history: item.history,
        target: item.target,
      })),
      laneTargets,
    });
    let keepReason = "";
    if (promptPlan.kind === "single-rotten" || promptPlan.kind === "single-lane") {
      const item = promptPlan.keepTargets[0];
      const rung = item.rung || (item.keep && item.keep.rung) ||
        (item.kind === "lane" ? "Next" : "Ready");
      const result = await this.requestFreshnessRefreshAnswers({
        keepReason: options.keepReason,
        dateText: options.dateText,
        now: options.now,
        keep: {
          raw: item.raw,
          entry: item.entry,
          ...item.keep,
          rung,
          allowance: this.freshnessDecayAllowanceFor(decayPolicy, rung),
          history: item.history,
          ...(item.kind === "lane" && !item.rung && !(item.keep && item.keep.rung) ? { lane: "next" } : {}),
          advance: options.advance === true,
          sourcePath: filePath,
          line: item.target && item.target.line,
        },
      });
      if (result.failed) {
        new Notice("Could not open Keep reason prompt; no tasks were updated");
        return false;
      }
      if (result.cancelled) return false;
      keepReason = result.keepReason;
    } else if (promptPlan.kind === "batch") {
      const result = await this.requestFreshnessRefreshAnswers({
        keepTargets: promptPlan.keepTargets,
        showWorkField: false,
        keepReason: options.keepReason,
        dateText: options.dateText,
        now: options.now,
        totalCount: keepTargets.length,
        sourcePath: filePath,
      });
      if (result.failed) {
        new Notice("Could not open Keep reason prompt; no tasks were updated");
        return false;
      }
      if (result.cancelled) return false;
      keepReason = result.keepReason;
    }
    if (promptPlan.kind !== "none") {
      if (this.laneReleaseDateText() !== localDayBefore) {
        new Notice("Day changed while the prompt was open; nothing was written");
        return false;
      }
      // A sibling named by the prompt's `((` is not a stale note (T11). A
      // supplied reason never opened a prompt, so nothing could have named one.
      if (typeof options.keepReason !== "string") {
        content = navContentAfterPrompt(cm, content, keepTargets.map((target) => target.line));
      }
    }
    if (
      cm &&
      typeof cm.getValue === "function" &&
      String(cm.getValue() || "") !== content
    ) {
      new Notice("Current note changed; no tasks were updated");
      return false;
    }
    const guarded = this.getCountedTaskWriteContext(cm, filePath, session);
    if (!guarded.valid || guarded.content !== content) {
      new Notice(
        guarded.valid
          ? "Active note changed; no tasks were updated"
          : guarded.error,
      );
      return false;
    }
    const commitNow = options.now instanceof Date ? options.now : new Date();
    const stampText = options.stampText || options.workLogStampText || formatTaskLogStamp(commitNow);
    const plan = planFreshStampBatchWithLogs(
      content,
      keepTargets,
      options.stamper,
      options.dateText,
      {
        keepReason,
        stampText,
        rottenTargets: rottenTargets.map((item) => ({ line: item.target.line, rung: item.keep.rung })),
        laneTargets: laneTargets.map((item) => ({ line: item.target.line, rung: item.keep.rung })),
        priorityProperty,
      },
    );
    if (!plan.ok) {
      new Notice(freshStampRefusalNotice(plan.refusal));
      return false;
    }
    // Uncounted lane rows with a prior-day stamp kept quietly: one
    // shared "early · not counted" tail on the stamp notice.
    let quietTail = "";
    for (const entry of plan.stamped) {
      if (entry.counted !== false) continue;
      const status = getObsidianTaskCheckboxStatus(entry.before);
      if (status !== "/" && status !== "*") continue;
      if (freshnessQuietNotCountedNotice(entry.before, options.dateText)) {
        quietTail = freshnessQuietNotCountedNotice(entry.before, options.dateText);
        break;
      }
    }
    if (plan.content !== content) {
      const nextLines = plan.content.split(/\r?\n/);
      const settled = this.applyNavSettledEditorWrite(cm, filePath, {
        expected: content,
        contents: plan.content,
        cursor: {
          line: cursor.line,
          ch: Math.min(
            Math.max(cursor.ch, 0),
            String(nextLines[cursor.line] || "").length,
          ),
        },
        identity: options.advance === true
          ? null
          : navTaskSettleIdentityAtLine(plan.content, cursor.line),
        today: options.dateText,
      });
      if (!settled || settled.applied !== true) {
        new Notice("Could not update task; no tasks were updated");
        return false;
      }
    }
    if (plan.rottenLogWrittenCount > 0 && plan.content !== content) {
      noteNavigationLogRecallUsed(this.app, "rotten", keepReason);
    }
    // Ctrl+Alt+F advances through the shared tail with the stamp text
    // as its preamble, giving one composed toast.
    const stampPreamble = this.finishFreshStamp(
      queueBefore,
      countsBefore,
      plan.stamped.map((entry) => ({
        path: filePath,
        line: entry.line,
        raw: entry.before,
      })),
      plan.stamped,
      options.dateText,
      {
        skipTail: skipTail + quietTail,
        workLogWrittenCount: plan.workLogWrittenCount,
        rottenLogWrittenCount: plan.rottenLogWrittenCount,
        deferNotice: options.advance === true,
      },
    );
    if (options.advance === true) {
      return await this.jumpToDueTask(1, {
        fromStamp: this.reviewAnchor,
        fromAdvance: true,
        preamble: stampPreamble,
      });
    }
    return true;
  }
}
