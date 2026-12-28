function reviewChecklistGroupScan(queue, entry, handledKeys) {
  const list = Array.isArray(queue) ? queue : [];
  const key = reviewQueueEntryKey(entry);
  const index = list.findIndex((candidate) => reviewQueueEntryKey(candidate) === key);
  if (index < 0) {
    return Object.freeze({ after: Object.freeze([]), before: Object.freeze([]) });
  }
  const tier = reviewEntryMachineTier(entry);
  const handled =
    handledKeys instanceof Set
      ? handledKeys
      : new Set(Array.isArray(handledKeys) ? handledKeys : []);
  const inGroup = (candidate) =>
    reviewEntryMachineTier(candidate) === tier &&
    !handled.has(reviewQueueEntryKey(candidate));
  return Object.freeze({
    after: Object.freeze(list.slice(index + 1).filter(inGroup)),
    before: Object.freeze(list.slice(0, index).filter(inGroup)),
  });
}

function reviewChecklistStageDoneLabel(entry, liveRows) {
  const stage = entry && typeof entry.stage === "string" ? entry.stage.trim() : "";
  if (!stage) return "";
  return (Array.isArray(liveRows) ? liveRows : []).some((row) => row.stage === stage)
    ? ""
    : stage.toUpperCase();
}

function formatReviewCtrlEnterDoneLine(taskText, tier, stageDone = false, stage = "") {
  const text = String(taskText || "").trim() || "task";
  const label = String(tier || "").toUpperCase();
  const stageLabel = stageDone && String(stage || "").trim()
    ? ` · ${String(stage).trim().toUpperCase()} ✓`
    : "";
  return `✓ Done · ${text}${stageLabel} · Ctrl+Enter → next ${label}`;
}

function formatReviewChecklistGroupEndNotice(options = {}) {
  const taskText = String(options.taskText || "").trim() || "task";
  const label = String(options.tier || "").toUpperCase();
  const skipped = Number.isInteger(options.skipped)
    ? Math.max(0, options.skipped)
    : 0;
  const stage = String(options.stage || "").trim();
  const stageLabel = stage ? ` · ${stage.toUpperCase()} ✓` : "";
  const ending = skipped > 0 ? `end of ${label} · ${skipped} skipped` : `${label} done`;
  const lines = [`✓ Done · ${taskText}${stageLabel} · ${ending}`];
  const nextLabel = String(options.nextLabel || "").trim();
  if (nextLabel) {
    lines.push(
      formatReviewAdvanceStopLine({
        nextLabel,
        commitments: options.commitments,
      }),
    );
  }
  return lines.join("\n");
}

function formatReviewClosedNotice(options = {}) {
  const commitments = Number.isInteger(options.commitments)
    ? Math.max(0, options.commitments)
    : 0;
  const postSkipped = Number.isInteger(options.postSkipped)
    ? Math.max(0, options.postSkipped)
    : 0;
  const rotten = Number.isInteger(options.rotten)
    ? Math.max(0, options.rotten)
    : 0;
  const prefix =
    (postSkipped > 0 ? `${postSkipped} POST still due · ` : "") +
    (commitments > 0 ? `${commitments} commitments still due · ` : "");
  return `${prefix}Review closed — ${rotten} ROTTEN left for later`;
}

class BobNavigationHotkeysChecklistWalkMixin {
  claimReviewWalkCtrlEnter(editor) {
    try {
      // While an answer is in flight or settling, the claim is swallowed
      // silently: the cycler treats the settled Promise as consumed.
      if (this.reviewWalkBusy()) {
        return Promise.resolve({ ok: false, reason: "busy" });
      }
      const landing = this.reviewLanding;
      if (!landing) {
        return null;
      }
      const todayText = this.laneReleaseDateText({});
      if (landing.day !== todayText) {
        return null;
      }
      const view = this.getActiveMarkdownView();
      if (
        !view ||
        !view.file ||
        !view.editor ||
        view.editor !== editor ||
        view.file.path !== landing.path
      ) {
        return null;
      }
      const cursor = getEditorCursor(editor);
      const text = cursor ? getEditorLine(editor, cursor.line) : null;
      if (text === null || String(text) !== landing.text) {
        return null;
      }
      const api = getReviewFreshnessApi(this.app);
      if (!reviewFreshnessSupportsChecklistTiers(api)) {
        return null;
      }
      if (!getReviewCyclerApi(this.app)) {
        return null;
      }
      const queue = this.readFreshnessQueue(api);
      const entry = matchReviewChecklistCursor(queue, {
        path: landing.path,
        line: cursor.line + 1,
        text: String(text),
      });
      const tier = reviewEntryMachineTier(entry);
      if (
        !entry ||
        (tier !== "pre" && tier !== "post") ||
        entry.path !== landing.path ||
        entry.originalMarkdown !== landing.text ||
        landing.tier !== tier
      ) {
        return null;
      }
      // The completion holds the gesture lock, settling afterwards.
      this.takeReviewWalkLock(REVIEW_GESTURE_LOCK_MS);
      try {
        this.reviewGestureSeq = Math.floor(numericOrDefault(this.reviewGestureSeq, 0)) + 1;
      } catch (_error) {
        this.reviewGestureSeq = 1;
      }
      const originTier = landing.tier;
      const successorOwner = this.beginReviewSuccessorGestureOwner({
        seq: this.reviewGestureSeq,
        epoch: Math.floor(numericOrDefault(this.reviewLandingEpoch, 0)),
        key: reviewQueueEntryKey(entry),
      }, "checklist");
      return Promise.resolve(
        this.completeReviewChecklistRow(editor, {
          api,
          queueBefore: queue,
          entry,
          filePath: landing.path,
          dateText: todayText,
          advance: true,
          withinGroup: true,
          successorOwner,
        }),
      )
        .then((ok) => {
          // The landing gave up, so the lock belongs to whatever came next.
          if (ok === null) return { ok: true };
          const destTier =
            this.reviewLanding && typeof this.reviewLanding.tier === "string"
              ? this.reviewLanding.tier
              : "";
          const crossedPre =
            ok === true &&
            originTier === "pre" &&
            destTier &&
            destTier !== "pre";
          this.settleReviewWalkLock(
            ok === true,
            crossedPre ? REVIEW_PRE_EXIT_SETTLE_MS : undefined,
          );
          return ok === true
            ? { ok: true }
            : { ok: false, reason: "not-completed" };
        })
        .catch(() => {
          this.settleReviewWalkLock(false);
          return { ok: false, reason: "not-completed" };
        })
        .finally(() => {
          this.releaseReviewSuccessorGestureOwner(successorOwner);
        });
    } catch (error) {
      return null;
    }
  }

  async filterLiveReviewEntries(entries, editor, activePath) {
    const contentByPath = new Map();
    const live = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
      const path = entry && typeof entry.path === "string" ? entry.path : "";
      if (!path) {
        continue;
      }
      if (!contentByPath.has(path)) {
        if (
          path === activePath &&
          editor &&
          typeof editor.getValue === "function"
        ) {
          contentByPath.set(path, String(editor.getValue() || ""));
        } else {
          const vault = this.app && this.app.vault;
          const file =
            vault && typeof vault.getAbstractFileByPath === "function"
              ? vault.getAbstractFileByPath(path)
              : null;
          contentByPath.set(
            path,
            file ? this.readLinkPickerNoteContent(path, file) : null,
          );
        }
      }
      const content = await contentByPath.get(path);
      if (content !== null && resolveReviewQueueLine(content, entry).ok) {
        live.push(entry);
      }
    }
    return live;
  }

  // Complete the row and land on the next one. Resolves true when it is done,
  // false when nothing was completed, and null when it was completed but the
  // landing gave up: the caller then leaves the walk lock alone.
  async completeReviewChecklistRow(cm, options = {}) {
    const walk = { releaseHold: WALK_NO_REFRESH_HOLD, landing: null, closeAfterBatch: {} };
    try {
      const done = await this.completeChecklistRowAndLand(cm, options, walk);
      if (!walk.landing) return done;
      await walk.landing.settled;
      return this.isReviewWalkLandingLive(walk.landing) ? done : null;
    } finally {
      walk.releaseHold();
      this.finishReviewWalkLanding(walk.landing);
      void walk.closeAfterBatch.run?.();
    }
  }

  // `walk` receives the refresh hold once the row is written, and the landing
  // token once nothing is left but landing.
  async completeChecklistRowAndLand(cm, options, walk) {
    const api = options.api;
    const entry = options.entry;
    const queueBefore = Array.isArray(options.queueBefore) ? options.queueBefore : [];
    const filePath = options.filePath;
    const advance = options.advance === true;
    const withinGroup = options.withinGroup === true;
    const todayText =
      typeof options.dateText === "string" && options.dateText
        ? options.dateText
        : this.laneReleaseDateText({});
    const tier = reviewEntryMachineTier(entry);
    if (!reviewFreshnessSupportsChecklistTiers(api)) {
      new Notice(REVIEW_CHECKLIST_UPDATE_LEDGER_NOTICE);
      return false;
    }
    const cycler = getReviewCyclerApi(this.app);
    if (!cycler) {
      new Notice(REVIEW_CHECKLIST_UPDATE_CYCLER_NOTICE);
      return false;
    }
    const prior =
      this.reviewAnchor &&
      reviewAnchorIsCurrentDay(this.reviewAnchor, todayText) &&
      Array.isArray(this.reviewAnchor.keys)
        ? this.reviewAnchor.keys
        : [];
    const priorKeyTexts =
      this.reviewAnchor &&
      reviewAnchorIsCurrentDay(this.reviewAnchor, todayText) &&
      this.reviewAnchor.keyTexts &&
      typeof this.reviewAnchor.keyTexts === "object"
        ? this.reviewAnchor.keyTexts
        : {};
    let verifiedPrior = [];
    try {
      verifiedPrior = verifyReviewKeyRefs(
        queueBefore,
        prior.map((key) => ({
          key,
          text:
            typeof priorKeyTexts[key] === "string" ? priorKeyTexts[key] : "",
        })),
      );
    } catch (error) {
      verifiedPrior = [];
    }
    const entryKey = reviewQueueEntryKey(entry);
    const positionSet = new Set([entryKey]);
    const handled = new Set([...positionSet, ...verifiedPrior]);
    const scanHandled = new Set(prior);
    scanHandled.add(entryKey);
    let nextPlan = null;
    if (advance && tier !== "post" && !withinGroup) {
      nextPlan = planReviewJump(queueBefore, {
        direction: 1,
        cursor: { path: filePath, line: entry.line, text: entry.originalMarkdown },
        anchor: buildReviewAnchor(queueBefore, Array.from(positionSet), entry.rank, todayText, { excludeKeys: verifiedPrior, answered: true }),
        todayText,
      });
    }
    // The close may settle the chore away from its line. Forget any earlier
    // jump first, so only this completion's own move can start the landing.
    this.reviewAnswerJump = null;
    const preClose = getEditorCursor(cm);
    const answeredLine = preClose ? preClose.line : entry.line - 1;
    let result;
    try {
      result = Number(cycler.version) >= 6
        ? await cycler.completeTaskAtCursor(cm, { successorJumpTarget: "return", closeAfterBatch: walk.closeAfterBatch })
        : await cycler.completeTaskAtCursor(cm);
    } catch (error) {
      new Notice("Not completed — not-closed");
      return false;
    }
    if (!result || result.ok !== true) {
      new Notice(`Not completed — ${result && result.reason ? result.reason : "not-closed"}`);
      return false;
    }
    walk.releaseHold = this.takeWalkRefreshHold();
    this.applyNavTaskSettleToCurrentEditor(cm, filePath, {
      joinHistory: true,
      today: todayText,
    });
    // Successor-link line from the cycler's additive `successorNotice`:
    // appended to whichever walk toast reports this close, keeping the
    // gesture's single toast (no second notification).
    const successorToastLine = result &&
        typeof result.successorNotice === "string"
      ? result.successorNotice.trim()
      : "";
    const withSuccessorToast = (toast) =>
      [toast, successorToastLine].filter(Boolean).join("\n");
    const jump =
      result && result.jump && typeof result.jump === "object" ? result.jump : null;
    if (jump && typeof this.followReviewWalkAfter === "function") {
      const taskText =
        entry && typeof entry.text === "string" && entry.text.trim()
          ? entry.text.trim()
          : "task";
      const origin = Object.freeze({
        seq: Math.floor(numericOrDefault(this.reviewGestureSeq, 0)),
        epoch: Math.floor(numericOrDefault(this.reviewLandingEpoch, 0)),
        day: todayText,
        path: filePath,
        line: Number.isInteger(entry.line) ? entry.line - 1 : 0,
        text: entry.originalMarkdown,
        key: entryKey,
        rowKey: entryKey,
        tier,
        taskText,
        rank: Number.isInteger(entry.rank) ? entry.rank : null,
        queueBefore: Object.freeze(
          queueBefore.map((row) => Object.freeze({ ...(row || {}) })),
        ),
      });
      this.addReviewAnsweredKeys(
        [{ key: entryKey, text: entry.originalMarkdown }],
        todayText,
      );
      this.recordReviewAnswer(
        {
          day: todayText,
          key: entryKey,
          rowKey: entryKey,
          tier,
          queueBefore,
        },
        "checklist",
        [{ key: entryKey, text: entry.originalMarkdown, tier }],
      );
      await this.followReviewWalkAfter(origin, {
        kind: "complete",
        notice: withSuccessorToast(`✓ Done · ${taskText}`),
        follow: jump,
        handledRefs: [{
          path: filePath,
          line: Number.isInteger(entry.line) ? entry.line - 1 : 0,
          raw: entry.originalMarkdown,
        }],
      }, { answeredChecklist: true });
      return true;
    }

    this.reviewLanding = null;
    this.reviewWalkCurrent = null;
    this.addReviewAnsweredKeys(
      [{ key: entryKey, text: entry.originalMarkdown }],
      todayText,
    );
    this.recordReviewAnswer(
      {
        day: todayText,
        key: entryKey,
        rowKey: entryKey,
        tier,
        queueBefore,
      },
      "checklist",
      [{ key: entryKey, text: entry.originalMarkdown, tier }],
    );
    // The pre-landing location for the `<C-o>` jump record: the completed row,
    // wherever its settle left it.
    const jumpOrigin = this.reviewAnswerJumpOrigin(
      Math.floor(numericOrDefault(this.reviewGestureSeq, 0)),
      { path: filePath, line: answeredLine },
    ) || {
      path: filePath,
      line: Number.isInteger(entry.line) ? entry.line - 1 : 0,
      ch: 0,
    };
    const taskText =
      entry && typeof entry.text === "string" && entry.text.trim()
        ? entry.text.trim()
        : "task";
    const landing = this.beginReviewWalkLanding(
      withSuccessorToast(`✓ Done · ${taskText}`),
    );
    walk.landing = landing;
    const groupWalk = withinGroup && tier === "pre" || tier === "post";
    let liveGroup = { after: [], before: [] };
    if (groupWalk) {
      const scan = reviewChecklistGroupScan(queueBefore, entry, scanHandled);
      const liveEntries = await this.filterLiveReviewEntries(
        scan.after.concat(scan.before),
        cm,
        filePath,
      );
      const liveKeys = new Set(liveEntries.map((row) => reviewQueueEntryKey(row)));
      liveGroup = {
        after: scan.after.filter((row) => liveKeys.has(reviewQueueEntryKey(row))),
        before: scan.before.filter((row) => liveKeys.has(reviewQueueEntryKey(row))),
      };
    }
    let stageDone = "";
    if (advance && entry && typeof entry.stage === "string" && entry.stage.trim()) {
      let stageRows;
      if (groupWalk) {
        stageRows = liveGroup.after.concat(liveGroup.before);
      } else {
        const scanned = reviewChecklistGroupScan(queueBefore, entry, scanHandled);
        const sameStage = scanned.after.concat(scanned.before).filter(
          (row) => row.stage === entry.stage,
        );
        stageRows = await this.filterLiveReviewEntries(sameStage, cm, filePath);
      }
      stageDone = reviewChecklistStageDoneLabel(entry, stageRows);
    }
    if (!this.isReviewWalkLandingLive(landing)) return null;
    if (groupWalk) {
      const liveGroupKeys = new Set(
        liveGroup.after.concat(liveGroup.before).map((row) => reviewQueueEntryKey(row)),
      );
      const scanned = reviewChecklistGroupScan(queueBefore, entry, scanHandled);
      for (const row of scanned.after.concat(scanned.before)) {
        if (!liveGroupKeys.has(reviewQueueEntryKey(row))) {
          positionSet.add(reviewQueueEntryKey(row));
          handled.add(reviewQueueEntryKey(row));
        }
      }
    }
    this.reviewAnchor = buildReviewAnchor(
      queueBefore,
      Array.from(positionSet),
      entry.rank,
      todayText,
      { excludeKeys: verifiedPrior, answered: true },
    );
    const remaining = reviewWalkRemaining(queueBefore, handled);

    if (groupWalk && advance) {
      for (const successor of liveGroup.after) {
        let landed;
        try {
          landed = await this.landOnReviewQueueEntry(successor, {
            jumpOrigin,
            landing,
          });
        } catch (error) {
          landed = { ok: false, stale: true };
        }
        if (landed && landed.expired) return null;
        if (landed && landed.ok) {
          this.reviewAnchor = buildReviewAnchor(
            queueBefore,
            [reviewQueueEntryKey(successor)],
            successor.rank,
            todayText,
          );
          const postLanding = tier === "post";
          const successorIndex = queueBefore.findIndex(
            (candidate) => reviewQueueEntryKey(candidate) === reviewQueueEntryKey(successor),
          );
          let landingNotice = buildReviewJumpNotice(
            successor,
            successorIndex >= 0 ? successorIndex + 1 : successor.rank,
            queueBefore.length,
            {
              todayText,
              trackers: reviewFreshnessSupportsTrackers(api),
              omitActionHint: withinGroup || postLanding,
              reviewEntryView:
                api && typeof api.reviewEntryView === "function"
                  ? (noticeEntry, noticeOptions) =>
                      api.reviewEntryView(noticeEntry, noticeOptions)
                  : null,
            },
          );
          if (postLanding) {
            landingNotice = appendReviewPostLandingTail(landingNotice, remaining);
          }
          const doneLine = withinGroup
            ? formatReviewCtrlEnterDoneLine(
                taskText,
                tier,
              Boolean(stageDone),
                entry.stage,
              )
            : `✓ Done · ${taskText}${stageDone ? ` · ${stageDone} ✓` : ""}`;
          new Notice(
            withSuccessorToast(
              [doneLine, landingNotice].filter(Boolean).join("\n"),
            ),
          );
          return true;
        }
        if (landed && landed.stale !== true) {
          new Notice(
            withSuccessorToast(`✓ Done · ${taskText}\n${REVIEW_JUMP_FAILED_NOTICE}`),
          );
          return true;
        }
      }
    }

    if (withinGroup && tier === "pre") {
      const anchor = buildReviewAnchor(
        queueBefore,
        Array.from(positionSet),
        entry.rank,
        todayText,
        { excludeKeys: verifiedPrior, answered: true },
      );
      const next = planReviewJump(queueBefore, {
        direction: 1,
        anchor,
        todayText,
      });
      const destTier =
        next && next.kind === "jump"
          ? reviewEntryMachineTier(next.entry)
          : "";
      const shouldCross =
        next &&
        next.kind === "jump" &&
        next.wrapped !== true &&
        destTier &&
        destTier !== "pre";
      if (shouldCross) {
        let landed;
        try {
          landed = await this.landOnReviewQueueEntry(next.entry, {
            jumpOrigin,
            landing,
          });
        } catch (error) {
          landed = { ok: false, stale: true };
        }
        if (landed && landed.expired) return null;
        if (landed && landed.ok) {
          this.reviewAnchor = buildReviewAnchor(
            queueBefore,
            [reviewQueueEntryKey(next.entry)],
            next.rank,
            todayText,
          );
          const doneLine = formatReviewChecklistGroupEndNotice({
            taskText,
            tier,
            skipped: liveGroup.before.length,
            stage: stageDone,
          });
          const boundary = buildReviewBoundaryNotice({
            originTier: "pre",
            destTier,
            commitmentsLeft: remaining.commitments,
            rottenLeft: remaining.rotten,
            postLeft: remaining.post,
          });
          const landingNotice = await this.composeReviewWalkLandingNotice(
            next.entry,
            next.rank,
            next.total,
            {
              wrapped: next.wrapped,
              todayText,
              api,
              remaining,
            },
          );
          if (!this.isReviewWalkLandingLive(landing)) return null;
          new Notice(
            withSuccessorToast(
              [doneLine, boundary, landingNotice].filter(Boolean).join("\n"),
            ),
          );
          return true;
        }
      }
      const nextLabel =
        next && next.kind === "jump" ? reviewEntryTierLabel(next.entry) : "";
      new Notice(
        withSuccessorToast(
          formatReviewChecklistGroupEndNotice({
            taskText,
            tier,
            skipped: liveGroup.before.length,
            stage: stageDone,
            nextLabel,
            commitments: remaining.commitments,
          }),
        ),
      );
      return true;
    }

    if (tier === "post") {
      if (!advance && liveGroup.after.length + liveGroup.before.length > 0) {
        const postLeft = liveGroup.after.length + liveGroup.before.length;
        new Notice(withSuccessorToast(`✓ Done · ${postLeft} POST left`));
      } else {
        new Notice(
          withSuccessorToast(
            formatReviewClosedNotice({
              commitments: remaining.commitments,
              postSkipped: liveGroup.before.length,
              rotten: remaining.rotten,
            }),
          ),
        );
      }
      return true;
    }

    if (!advance) {
      new Notice(withSuccessorToast(`✓ Done · ${remaining.pre} PRE left`));
      return true;
    }
    const doneLine = `✓ Done · ${taskText}${stageDone ? ` · ${stageDone} ✓` : ""}`;
    if (!nextPlan || nextPlan.kind !== "jump") {
      new Notice(withSuccessorToast(doneLine));
      return true;
    }
    const landed = await this.landOnReviewQueueEntry(nextPlan.entry, {
      jumpOrigin,
      landing,
    });
    if (landed.expired) return null;
    if (!landed.ok) {
      new Notice(withSuccessorToast(doneLine));
      return true;
    }
    this.reviewAnchor = buildReviewAnchor(
      queueBefore, [reviewQueueEntryKey(nextPlan.entry)], nextPlan.rank, todayText,
    );
    let landingNotice = buildReviewJumpNotice(
      nextPlan.entry, nextPlan.rank, nextPlan.total, {
        wrapped: nextPlan.wrapped,
        todayText,
        trackers: reviewFreshnessSupportsTrackers(api),
        reviewEntryView:
          api && typeof api.reviewEntryView === "function"
            ? (noticeEntry, noticeOptions) => api.reviewEntryView(noticeEntry, noticeOptions)
            : null,
      },
    );
    const destTier = reviewEntryMachineTier(nextPlan.entry);
    const boundary = buildReviewBoundaryNotice({
      originTier: tier, destTier,
      commitmentsLeft: remaining.commitments,
      rottenLeft: remaining.rotten, postLeft: remaining.post,
    });
    if (destTier === "post") {
      landingNotice = appendReviewPostLandingTail(landingNotice, remaining);
    }
    new Notice(
      withSuccessorToast(
        [doneLine, boundary, landingNotice].filter(Boolean).join("\n"),
      ),
    );
    return true;
  }
}
