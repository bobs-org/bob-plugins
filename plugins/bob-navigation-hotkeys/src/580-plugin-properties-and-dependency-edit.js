class BobNavigationHotkeysPropertyDependencyMixin {

  async deleteProjectNoteScheduledValue(
    cm,
    cursor,
    filePath,
    expectedLine,
    expectedValue,
    options = {},
  ) {
    const writeContext = this.getProjectScheduledWriteContext(
      cm,
      cursor,
      filePath,
      expectedLine,
      expectedValue,
      "deleted",
    );
    if (!writeContext.valid) {
      new Notice(writeContext.error);
      return null;
    }

    const today = new Date();
    const recoveryByLine = await buildTargetScheduledRecoveryByLine(
      this.app,
      filePath,
      writeContext.content,
      getProjectScheduleRecoveryTargetLines(writeContext.content),
      today,
      { projectScheduled: null },
    );
    const guarded = this.getProjectScheduledWriteContext(
      cm,
      cursor,
      filePath,
      expectedLine,
      expectedValue,
      "deleted",
    );
    if (!guarded.valid || guarded.content !== writeContext.content) {
      new Notice(
        guarded.valid
          ? "Active project note changed; scheduled was not deleted"
          : guarded.error,
      );
      return null;
    }
    const plan = planProjectScheduledDelete(
      writeContext.content,
      cursor.line,
      {
        today,
        recoveryByLine,
        markUnblockedLine: navFreshnessMarkUnblockedLine(
          this.getFreshnessApi(),
        ),
        ...navNoteScopeFlags(filePath),
      },
    );
    if (!plan.valid) {
      new Notice(plan.error);
      return null;
    }

    const plannedSource = splitMarkdownContent(plan.content);
    let finalLine = plannedSource.lines[plan.cursorLine] || "";
    if (finalLine !== String(expectedLine || "")) {
      const stamper = this.getFreshnessStampLine();
      if (typeof stamper === "function") {
        finalLine = applyFreshStampLine(
          finalLine,
          stamper,
          this.getFreshnessDateText(),
          { content: writeContext.content, line: cursor.line },
        );
        plannedSource.lines[plan.cursorLine] = finalLine;
      }
    }
    const finalContent = plannedSource.lines.join(plannedSource.lineEnding);
    try {
      if (
        plan.changed &&
        !applyNavGesturePostimage(
          this,
          cm,
          filePath,
          writeContext.content,
          finalContent,
          {
            line: plan.cursorLine,
            ch: Math.min(Math.max(cursor.ch, 0), finalLine.length),
          },
          options,
        )
      ) {
        throw new Error("Editor cannot replace note content");
      }
    } catch (error) {
      new Notice("Could not delete project scheduled");
      return null;
    }

    // §13.19 schedule_cascade: a delete runs the same subtree pass as
    // Depends on.
    let deletedScheduleSubtreeSuffix = "";
    if (plan.changed) {
      const deletedCascade = await this.applyScheduleSubtreePass(
        filePath,
        writeContext.content,
        String(cm.getValue ? cm.getValue() : finalContent) || finalContent,
        { today },
      );
      if (deletedCascade.subtree) {
        const suffix = subtreePassNoticeSuffix(deletedCascade.subtree);
        if (suffix) {
          deletedScheduleSubtreeSuffix = ` ${suffix}`;
        }
      }
    }

    new Notice(
      `scheduled ✗ removed${
        plan.removedScheduledTaskCount > 0
          ? `; removed propagated schedule from ${formatCountLabel(
              plan.removedScheduledTaskCount,
              "task",
            )}`
          : ""
      }${scheduledRecoveryNoticeSuffix({
        ready: plan.recoveredReadyTaskCount,
        next: plan.recoveredNextTaskCount,
        inProgress: plan.recoveredInProgressTaskCount,
        stillBlocked: plan.stillBlockedTaskCount,
        deferred: plan.deferredRecoveryTaskCount,
      })}${deletedScheduleSubtreeSuffix}`,
    );
    return { deleted: true, line: navSettledLineText(cm, finalLine, options) };
  }


  async setBulletPropertyValue(cm, cursor, name, value, options = {}) {
    const propertyName = normalizeBulletPropertyName(name);
    return await this.setInlineBulletPropertyValues(
      cm,
      cursor,
      [{ name, value }],
      propertyName === "scheduled" ? value : null,
      options,
    );
  }

  async setBulletPriorityValue(
    cm,
    cursor,
    filePath,
    lineText,
    property,
    level,
    context = {},
  ) {
    if (!property || property.values !== "priority" || !level) {
      new Notice("Could not update priority: invalid configured level");
      return false;
    }

    const baseDate =
      context.baseDate instanceof Date
        ? getLocalDateStart(context.baseDate)
        : getLocalDateStart(new Date());
    // A decay write reuses the previewed date (what you see is what you get)
    // instead of rolling a fresh one. The override holds an already-formatted
    // `date` plus its window `offset` for the reason text.
    const precomputedRoll =
      context.precomputedRoll && typeof context.precomputedRoll === "object"
        ? context.precomputedRoll
        : null;
    const precomputedMatch =
      precomputedRoll &&
      /^(\d{4})-(\d{2})-(\d{2})/.exec(
        normalizeBulletPropertyValue(precomputedRoll.date),
      );
    const roll =
      precomputedMatch &&
      Number.isInteger(Number(precomputedRoll.offset)) &&
      getPriorityRollBounds(level) !== null &&
      Number(precomputedRoll.offset) >= getPriorityRollBounds(level).minDays &&
      Number(precomputedRoll.offset) <= getPriorityRollBounds(level).maxDays
        ? Object.freeze({
            date: new Date(
              Number(precomputedMatch[1]),
              Number(precomputedMatch[2]) - 1,
              Number(precomputedMatch[3]),
            ),
            offset: Number(precomputedRoll.offset),
          })
        : rollPriorityScheduledDateWithOffset(
            level,
            baseDate,
            typeof context.random === "function" ? context.random : Math.random,
          );
    const rolledDate = roll.date;
    const rolledValue = formatBulletPropertyDate(rolledDate);
    const levelIndex = normalizePriorityLevelIndex(property, level);
    // Read the live line rather than the captured one so the transition is correct
    // even if `lineText` was not supplied; the writers' own expectedLine guard is
    // what aborts the whole write if the note moved underneath us.
    const currentLine = getEditorLine(cm, cursor.line) ?? lineText ?? "";
    const priorityField = findBulletPropertyField(currentLine, property.name);
    const fromLevelLabel = getPriorityRollFromLevelLabel(property, priorityField ? priorityField.value : "");
    const propertyContext =
      context.propertyContext ||
      getProjectNotePropertyContext(
        cm && typeof cm.getValue === "function" ? cm.getValue() : "",
        cursor.line,
      );
    const scheduledTarget = resolveBulletPropertyTarget(
      property.schedules,
      propertyContext,
    );
    const schedulingWorkLogForPriority =
      context.schedulingWorkLog || context.workLog || null;
    if (scheduledTarget.kind === "project-inline") {
      const expectedScheduledField = findBulletPropertyField(
        currentLine,
        property.schedules,
      );
      const expectedScheduledValue = expectedScheduledField
        ? expectedScheduledField.value
        : "";
      return await this.setProjectNoteScheduledValue(
        cm,
        cursor,
        filePath,
        lineText,
        expectedScheduledValue,
        rolledValue,
        {
          inlineEdits: [{ name: property.name, value: level.value }],
          today: baseDate,
          now: context.now,
          stampText: context.stampText,
          scheduleLog: context.scheduleReasonOverride
            ? buildPriorityDecayScheduleLogPayload(
                expectedScheduledValue,
                rolledValue,
                context.scheduleReasonOverride,
              )
            : buildPriorityRollScheduleLog({
                source: "priority",
                level,
                rolledDays: roll.offset,
                fromLevelLabel,
                from: expectedScheduledValue,
                to: rolledValue,
              }),
          decayRottenLogBody: context.decayRottenLogBody,
          decayRottenLogStampText: context.decayRottenLogStampText,
          settleNav: context.settleNav === true,
          settleNavIdentity: context.settleNavIdentity,
          noticeOverride: context.noticeOverride,
          schedulingWorkLog: schedulingWorkLogForPriority,
          buildNotice: (outcome) =>
            buildPriorityNoticeModel({
              property,
              level,
              levelIndex,
              baseDate,
              scheduledValues: [outcome.scheduled || rolledValue],
              taskCount: 1,
              scope: "project",
              roll: context.noticeRoll || null,
              outcome: {
                ...outcome,
                scheduleLoggedTaskCount:
                  outcome.scheduleLogOutcome === "added" ||
                  outcome.scheduleLogOutcome === "created"
                    ? 1
                    : 0,
              },
            }),
        },
      );
    }

    return await this.setInlineBulletPropertyValues(
      cm,
      cursor,
      [
        { name: property.name, value: level.value },
        { name: property.schedules, value: rolledValue },
      ],
      rolledValue,
      {
        filePath,
        expectedLine: lineText,
        today: baseDate,
        now: context.now,
        stampText: context.stampText,
        scheduleLog: context.scheduleReasonOverride
          ? buildPriorityDecayScheduleLogPayload(
              (findBulletPropertyField(currentLine, property.schedules) || {}).value || "",
              rolledValue,
              context.scheduleReasonOverride,
            )
          : buildPriorityRollScheduleLog({
              source: "priority",
              level,
              rolledDays: roll.offset,
              fromLevelLabel,
              from: (findBulletPropertyField(currentLine, property.schedules) || {}).value || "",
              to: rolledValue,
            }),
        decayRottenLogBody: context.decayRottenLogBody,
        decayRottenLogStampText: context.decayRottenLogStampText,
        settleNav: context.settleNav === true,
        settleNavIdentity: context.settleNavIdentity,
        noticeOverride: context.noticeOverride,
        schedulingWorkLog: schedulingWorkLogForPriority,
        buildNotice: (outcome) =>
          buildPriorityNoticeModel({
            property,
            level,
            levelIndex,
            baseDate,
            scheduledValues: [rolledValue],
            taskCount: 1,
            scope: "task",
            roll: context.noticeRoll || null,
            outcome: {
              blockedTaskCount: outcome.blocked ? 1 : 0,
              recoveryCounts: outcome.recoveryCounts,
              scheduleLoggedTaskCount:
                outcome.scheduleLogOutcome === "added" ||
                outcome.scheduleLogOutcome === "created"
                  ? 1
                  : 0,
              schedulingWorkLogWrittenCount:
                outcome.schedulingWorkLogWrittenCount || 0,
              removedPomodoroLinkCount: outcome.removedPomodoroLinkCount,
              pomodoroPruneFailed: outcome.pomodoroPruneFailed,
            },
          }),
        // Rebuild an existing schedules field after the priority, matching the
        // counted writer, so a level value outside Tasks' priority names can
        // never hide the rolled date from a right-to-left trailing-field parse.
        reorderPropertyNames: [property.schedules],
      },
    );
  }

  // Single-transaction Depends-On writer (§6.6).
  async applyDependencyEdit(args = {}) {
    try {
      const editor =
        args.editor ||
        (args.cm !== undefined ? args.cm : null);
      const parentPath = normalizeVaultRelativePath(
        args.parentPath || args.filePath || "",
      );
      const parentLine = Math.floor(
        numericOrDefault(
          args.parentLine !== undefined ? args.parentLine : args.line,
          Number.NaN,
        ),
      );
      if (!parentPath || !Number.isFinite(parentLine)) {
        return Object.freeze({ ok: false, reason: "invalid-ref" });
      }
      const originalContent =
        args.content !== undefined
          ? String(args.content)
          : editor && typeof editor.getValue === "function"
            ? String(editor.getValue() || "")
            : null;
      if (originalContent === null) {
        return Object.freeze({ ok: false, reason: "no-content" });
      }
      let content = originalContent;
      const add = Array.isArray(args.add) ? args.add : [];
      const remove = Array.isArray(args.remove) ? args.remove : [];
      const blocksExisting = Array.isArray(args.blocksExisting) ? args.blocksExisting : null;
      const files = new Map();
      if (args.files instanceof Map) {
        for (const [filePath, fileContent] of args.files) {
          files.set(normalizeVaultRelativePath(filePath), String(fileContent || ""));
        }
      } else if (args.files && typeof args.files === "object") {
        for (const filePath of Object.keys(args.files)) {
          files.set(
            normalizeVaultRelativePath(filePath),
            String(args.files[filePath] || ""),
          );
        }
      }
      if (!files.has(parentPath)) {
        files.set(parentPath, content);
      }
      const taskIdPreparations = Array.isArray(args.taskIdPreparations)
        ? args.taskIdPreparations
        : [];
      const preparedParent = applyTiePromptPreparations(content, parentPath, taskIdPreparations);
      if (preparedParent === null) {
        return Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true });
      }
      content = preparedParent;
      files.set(parentPath, content);
      const parentBlockIdBefore = normalizeBulletPropertyValue(
        args.parentBlockId || getTrailingBlockId(String(content).split(/\r?\n/)[parentLine] || ""),
      );
      // Every note the edit touches is loaded: the add/remove targets plus
      // every note already linked on the line (open buffers first, else the
      // vault). A link whose note cannot be loaded stays verbatim in the
      // planner (or drops when removed), so one cross-note prerequisite
      // never blocks every other add or remove.
      const resolveLinkpath = this.dependencyLinkpathResolver();
      const wanted = new Set([parentPath]);
      for (const ref of [...add, ...remove, ...(blocksExisting || [])]) {
        const normalized = normalizeDependencyTargetRef(ref);
        if (normalized.path && normalized.blockId) {
          wanted.add(normalized.path);
        }
      }
      const existingLinks = collectDependencyNavigationBullets(content, parentLine);
      if (!existingLinks.reason) {
        for (const target of existingLinks.targets) {
          const targetPath = dependencyPathForLinkNote(
            target.note,
            parentPath,
            resolveLinkpath,
          );
          if (targetPath) {
            wanted.add(targetPath);
          }
        }
      }
      for (const filePath of wanted) {
        if (files.has(filePath)) {
          continue;
        }
        const loaded = await this.readDependencyNoteContent(
          filePath,
          editor,
          parentPath,
        );
        if (loaded === null) {
          if (filePath === parentPath) {
            return Object.freeze({ ok: false, reason: "target-not-found" });
          }
          continue;
        }
        files.set(filePath, loaded);
      }
      const mirrorTouch = args.mirrorTouch === true;
      const registry = args.registry || (await readTasksStatusRegistry(this.app));
      const vaultContents =
        args.vaultContents !== undefined
          ? args.vaultContents
          : needsDependencyRecoverySnapshot(content, parentLine, remove, mirrorTouch, add)
            ? await this.readDependencyRecoveryVaultContents(parentPath, content)
            : null;
      const scopeFlags = navNoteScopeFlags(parentPath);
      // §13.19: read the sub-project descendants before planning, so
      // commitment transfer sees the lanes the pass is about to block.
      const subtreePrep = await this.prepareSubtreeForDependencyPlan(
        parentPath,
        content,
        { files, add, remove, mirrorTouch, today: args.today || new Date() },
      );
      let plan = planDependencyEdit({
        content,
        parentLine,
        parentPath,
        add,
        remove,
        files,
        vaultFiles: this.readDependencyVaultFileList(),
        resolveLinkpath,
        blocksLinesEnabled:
          args.blocksLinesEnabled !== undefined
            ? args.blocksLinesEnabled === true
            : loadBlocksLinesEnabled(),
        ...(blocksExisting ? { blocksExisting } : {}),
        mirrorTouch,
        ...(subtreePrep && subtreePrep.lanes.length > 0
          ? { projectLaneStatuses: subtreePrep.lanes }
          : {}),
        recovery: {
          registry,
          today: args.today || new Date(),
          vaultContents,
          markUnblockedLine: navFreshnessMarkUnblockedLine(
            typeof this.getFreshnessApi === "function"
              ? this.getFreshnessApi()
              : null,
          ),
          ...scopeFlags,
        },
      });
      if (!plan.ok) {
        return Object.freeze({ ok: false, reason: plan.reason });
      }
      // Same-note reversal (§22 one-undo): an optional second dependent edit
      // in the same note folds into this transaction, so one Ctrl+Z restores
      // the prior tie. Both edits share the guards already checked by
      // `planTieChange`; lane transfer, stamps, and consumption run once.
      let secondPlan = null;
      let secondParentLineNext = null;
      let secondBlockIdBefore = "";
      const secondDependent = args.secondDependent && typeof args.secondDependent === "object"
        ? args.secondDependent
        : null;
      if (
        secondDependent &&
        Number.isInteger(secondDependent.parentLine) &&
        normalizeVaultRelativePath(secondDependent.parentPath || parentPath) === parentPath &&
        (Array.isArray(secondDependent.add) || Array.isArray(secondDependent.remove))
      ) {
        const secondAdd = Array.isArray(secondDependent.add) ? secondDependent.add : [];
        const secondRemove = Array.isArray(secondDependent.remove) ? secondDependent.remove : [];
        if (secondAdd.length > 0 || secondRemove.length > 0) {
          secondBlockIdBefore = normalizeBulletPropertyValue(
            secondDependent.blockId ||
              getTrailingBlockId(String(content).split(/\r?\n/)[secondDependent.parentLine] || ""),
          );
          const mappedSecondLine = mapLineThroughLineEdits(
            secondDependent.parentLine,
            plan.lineEdits,
          );
          if (mappedSecondLine === null) {
            return Object.freeze({ ok: false, reason: "changed — reopen" });
          }
          const secondFiles = new Map(files);
          secondFiles.set(parentPath, plan.nextContent);
          const plannedSecond = planDependencyEdit({
            content: plan.nextContent,
            parentLine: mappedSecondLine,
            parentPath,
            add: secondAdd,
            remove: secondRemove,
            files: secondFiles,
            vaultFiles: this.readDependencyVaultFileList(),
            resolveLinkpath,
            blocksLinesEnabled:
              args.blocksLinesEnabled !== undefined
                ? args.blocksLinesEnabled === true
                : loadBlocksLinesEnabled(),
            mirrorTouch,
            ...(subtreePrep && subtreePrep.lanes.length > 0
              ? { projectLaneStatuses: subtreePrep.lanes }
              : {}),
            recovery: {
              registry,
              today: args.today || new Date(),
              vaultContents,
              markUnblockedLine: navFreshnessMarkUnblockedLine(
                typeof this.getFreshnessApi === "function"
                  ? this.getFreshnessApi()
                  : null,
              ),
              ...scopeFlags,
            },
          });
          if (!plannedSecond.ok) {
            return Object.freeze({ ok: false, reason: plannedSecond.reason });
          }
          secondPlan = plannedSecond;
          secondParentLineNext = Number.isInteger(plannedSecond.parentLineNext)
            ? plannedSecond.parentLineNext
            : mappedSecondLine;
          plan = composeTieDependencyPlans(plan, secondPlan);
        }
      }
      if (typeof args.confirmMintedIds === "function" && mirrorTouch !== true) {
        const mcCtx = { content, parentPath, parentLine, add, remove, files, vaultFiles: this.readDependencyVaultFileList(), resolveLinkpath, blocksLinesEnabled: (args.blocksLinesEnabled !== undefined ? args.blocksLinesEnabled === true : loadBlocksLinesEnabled()), blocksExisting, mirrorTouch, lanes: (subtreePrep && subtreePrep.lanes.length > 0 ? subtreePrep.lanes : null), registry, vaultContents, scopeFlags, today: args.today || new Date(), markUnblockedLine: navFreshnessMarkUnblockedLine(typeof this.getFreshnessApi === "function" ? this.getFreshnessApi() : null), secondDependent };
        const mc = await mintConfirmDependencyPlans({ plan, secondPlan, secondDependent, confirmMintedIds: args.confirmMintedIds, ctx: mcCtx });
        if (!mc.ok) return mc.result;
        plan = mc.plan; secondPlan = mc.secondPlan;
      }
      if (!plan.changed) {
        // The dependent's bytes can already match (a hand-typed canonical
        // line) while cross-note BLOCKS follow-ups still have work (BW10).
        if ((plan.blocksFollowUps || []).length > 0) {
          let blocks = Object.freeze({ ok: true, failed: Object.freeze([]) });
          try {
            blocks = await this.applyBlocksFollowUps(plan.blocksFollowUps);
          } catch (_error) {
            blocks = Object.freeze({
              ok: false,
              failed: Object.freeze((plan.blocksFollowUps || []).map((entry) => entry.path)),
            });
          }
          const failed = [
            ...(plan.blocksFailedPaths || []),
            ...((blocks && blocks.failed) || []),
          ];
          return Object.freeze({
            ok: true,
            reason: null,
            notice: withBlocksFollowUpNotice(plan.notice, failed),
            blocks,
          });
        }
        return Object.freeze({ ok: true, reason: "unchanged", notice: plan.notice });
      }
      const promotedTaskNotePaths = navPromotedDependencyTaskNotePaths(
        plan,
        parentPath,
        mirrorTouch,
      );
      // §13.19: plan the subtree pass before the commit, off the predicted
      // content, and fold its newly-Blocked targets into the deferred daily
      // cleanup below. Descendants are written after the commit through the
      // shared transaction; a stale one is skipped, never rolled back.
      const subtreePlanned = subtreePrep
        ? await this.planSubtreePassForPrjEdit(
            parentPath,
            content,
            plan.nextContent,
            {
              files,
              descendantTexts: subtreePrep.texts,
              childrenMap: subtreePrep.childrenMap,
              notePaths: subtreePrep.notePaths,
              today: args.today || new Date(),
              registry,
              mirrorTouch,
              markUnblockedLine: navFreshnessMarkUnblockedLine(
                typeof this.getFreshnessApi === "function"
                  ? this.getFreshnessApi()
                  : null,
              ),
            },
          )
        : null;
      const subtreePomodoroTargets = subtreePlanned
        ? subtreePlanned.pass.pomodoroTargets || []
        : [];
      // §13.10: consume the live Pomodoro links of `^prj` and its newly
      // Blocked residents. A cleanup failure is reported, never rolled
      // back; reconcile repairs it within one interval.
      let commitPlan = plan;
      if (subtreePomodoroTargets.length > 0 && plan.summary && plan.summary.project) {
        commitPlan = {
          ...plan,
          summary: {
            ...plan.summary,
            project: {
              ...plan.summary.project,
              pomodoroTargets: Object.freeze([
                ...(plan.summary.project.pomodoroTargets || []),
                ...subtreePomodoroTargets,
              ]),
            },
          },
        };
      }
      // Tie absorption (§22): a new dependency absorbs the pair's plain
        // links. Same-note sides fold into the dependent's one transaction;
        // cross-note sides become follow-ups after the commit. Hand-edit
        // mirrors never absorb (they report one notice instead; reconcile
        // folds).
        let tieAbsorbed = null;
        let tieFollowUps = [];
        let tieSkippedPaths = [];
        let tieLinksResult = Object.freeze({
          changed: false,
          added: 0,
          dropped: 0,
          mirrorDropped: 0,
          mirrorFailed: Object.freeze([]),
          failed: Object.freeze([]),
        });
        const tieIsWritable = tieNavNoteIsWritable(
          this,
          args.today || new Date(),
        );
        if (!mirrorTouch && plan.changed && add.length > 0) {
          const tieParentBlockId = parentBlockIdBefore;
          const tiePairs = add
            .map(normalizeDependencyTargetRef)
            .filter((ref) => ref.path && ref.blockId)
            .map((ref) => ({
              owner: {
                path: parentPath,
                blockId: tieParentBlockId || "",
                line: plan.parentLineNext,
              },
              other: { path: ref.path, blockId: ref.blockId },
            }));
          try {
            tieAbsorbed = absorbTiePairsFromContents({
              contents: new Map([[parentPath, commitPlan.nextContent]]),
              pairs: tiePairs,
              paths: [parentPath],
              resolveLinkpath,
              isWritable: tieIsWritable,
            });
          } catch (_error) {
            tieAbsorbed = null;
          }
          if (tieAbsorbed && tieAbsorbed.changed.length > 0) {
            commitPlan = {
              ...commitPlan,
              nextContent: tieAbsorbed.contents.get(parentPath),
            };
          }
          const byPath = new Map();
          for (const pair of tiePairs) {
            const otherPath = normalizeVaultRelativePath(pair.other.path);
            if (!otherPath || otherPath === parentPath) {
              continue;
            }
            if (!byPath.has(otherPath)) {
              byPath.set(otherPath, []);
            }
            byPath.get(otherPath).push(pair);
          }
          for (const [otherPath, otherPairs] of byPath) {
            let writable = false;
            try {
              writable = tieIsWritable(otherPath) === true;
            } catch (_error) {
              writable = false;
            }
            if (!writable) {
              tieSkippedPaths.push(otherPath);
              continue;
            }
            const preimage = blocksNotePreimage(
              otherPath,
              files,
              plan.preparations,
            );
            if (typeof preimage !== "string") {
              tieSkippedPaths.push(otherPath);
              continue;
            }
            tieFollowUps.push(
              Object.freeze({ path: otherPath, preimage, pairs: Object.freeze(otherPairs.slice()) }),
            );
          }
        }
        tieLinksResult = applyTieLinksToContent(
          commitPlan.nextContent,
          parentPath,
          args.tieLinks,
          { resolveLinkpath, vaultFiles: this.readDependencyVaultFileList() || [] },
        );
        if (tieLinksResult.changed) {
          commitPlan = { ...commitPlan, nextContent: tieLinksResult.nextContent };
        }
      let pomodoroPrep = null;
      if (!mirrorTouch) {
        // Freshness stamps the dependent's post-plan line: a same-note
        // prerequisite above it can gain a BLOCKS line and shift it.
        // Stamping before the Pomodoro fold keeps the line index valid.
        // A same-note reversal stamps both dependents in the one transaction.
        const firstStampLine = lineForTrailingTaskId(
          commitPlan.nextContent,
          parentBlockIdBefore,
          plan.parentLineNext,
        );
        if (Number.isInteger(firstStampLine)) {
          commitPlan = {
            ...commitPlan,
            nextContent: this.stampDependencyParentLine(
              commitPlan.nextContent,
              firstStampLine,
              args.stamper,
              args.dateText,
            ),
          };
        }
        const secondStampLine = lineForTrailingTaskId(
          commitPlan.nextContent,
          secondBlockIdBefore,
          secondParentLineNext,
        );
        if (Number.isInteger(secondStampLine) && secondStampLine !== firstStampLine) {
          commitPlan = {
            ...commitPlan,
            nextContent: this.stampDependencyParentLine(
              commitPlan.nextContent,
              secondStampLine,
              args.stamper,
              args.dateText,
            ),
          };
        }
        pomodoroPrep = await prepareProjectPomodoroCleanup(
          (snapshotOptions) =>
            this.readDeferredPomodoroSnapshot(this.app, snapshotOptions),
          commitPlan,
          parentPath,
          content,
          args.today || new Date(),
          getNavigationPomodoroThemesApi(this.app),
        );
        if (pomodoroPrep.commitContent !== commitPlan.nextContent) {
          commitPlan = { ...commitPlan, nextContent: pomodoroPrep.commitContent };
        }
      }
      // Tie drops that share a note with a BLOCKS mirror ride that note's
      // single follow-up write; notes with no mirror go through the
      // standalone tie applier. Both run inside the transaction, after the
      // dependent commit, so a failed commit writes nothing anywhere.
      const tieExtra = { dropped: 0, mirrorDropped: 0, failed: [] };
      const outcome = await applyDependencyEditTransaction(commitPlan, {
        // The hand-edit mirror never writes cross-note targets' `[id::]`;
        // the hooks reconcile them (contract §4).
        prepareTargetFile: mirrorTouch
          ? async () => ({ ok: true })
          : (filePath, preparation) =>
              this.prepareDependencyTargetNote(filePath, preparation),
        applyBlocksFollowUps: async (followUps) => {
          const byPath = new Map();
          for (const followUp of tieFollowUps) {
            if (!byPath.has(followUp.path)) {
              byPath.set(followUp.path, []);
            }
            byPath.get(followUp.path).push(...(followUp.pairs || []));
          }
          const merged = (Array.isArray(followUps) ? followUps : []).map((entry) => {
            const pairs = byPath.get(normalizeVaultRelativePath(entry && entry.path));
            byPath.delete(normalizeVaultRelativePath(entry && entry.path));
            if (!pairs || pairs.length === 0) {
              return entry;
            }
            return { ...entry, tiePairs: pairs };
          });
          const tieOnly = [...byPath].map(([path, pairs]) =>
            Object.freeze({
              path,
              preimage: (tieFollowUps.find((entry) => entry.path === path) || {}).preimage,
              pairs: Object.freeze(pairs.slice()),
            }),
          );
          if (tieOnly.length > 0) {
            try {
              const tieOutcome = await applyTieLinksFollowUps({
                app: this.app,
                followUps: tieOnly,
                resolveLinkpath,
                isWritable: tieIsWritable,
              });
              tieExtra.dropped += tieOutcome.dropped || 0;
              tieExtra.mirrorDropped += tieOutcome.mirrorDropped || 0;
              tieExtra.failed.push(...(tieOutcome.failed || []));
            } catch (_error) {
              for (const entry of tieOnly) {
                tieExtra.failed.push(entry.path);
              }
            }
          }
          const blocksOutcome = await this.applyBlocksFollowUps(merged);
          tieExtra.dropped += blocksOutcome.tieDropped || 0;
          tieExtra.mirrorDropped += blocksOutcome.tieMirrorDropped || 0;
          tieExtra.failed.push(...(blocksOutcome.tieFailed || []));
          return blocksOutcome;
        },
        planSubtreePass: subtreePlanned ? async () => subtreePlanned : null,
        writeSubtreePass: async (planned) => {
          const wrote = await this.writeSubtreePass(planned.pass);
          return Object.freeze({
            blocked: planned.pass.blocked,
            recovered: planned.pass.recovered,
            written: wrote.written,
            skipped: wrote.skipped,
          });
        },
        commitDependentContent: (nextContent) => {
          if (!editor) {
            return { ok: false, reason: "no-editor" };
          }
          if (typeof editor.getValue === "function") {
            const live = String(editor.getValue() || "");
            if (live !== originalContent) {
              return { ok: false, reason: "stale-editor" };
            }
          }
          // Stamped above (the hand-edit mirror never stamps freshness).
          const committed = navApplySettledEditorPostimage(
            this,
            editor,
            parentPath,
            originalContent,
            nextContent,
            {
              annotation: BLOCKS_MACHINE_WRITE_ANNOTATION,
              today: args.today || new Date(),
            },
          );
          return committed.ok
            ? { ok: true, contents: committed.contents }
            : { ok: false, reason: "commit-failed" };
        },
      });
      if (!outcome.ok && outcome.reason === "stale-editor") {
        new Notice("changed — reopen");
      }
      if (!outcome.ok) {
        return outcome;
      }
      // A failed follow-up leaves a reconcile-folded plain link and an
      // honest suffix, never a rolled-back dependency.
      const tieNotice = (notice) =>
        withLinkedFromFollowUpNotice(
          withTieAbsorptionFailureSuffix(
          withTieAbsorptionNotice(notice, {
            dropped:
              (tieAbsorbed ? tieAbsorbed.dropped : 0) +
              tieExtra.dropped +
              tieLinksResult.dropped,
            mirrorDropped:
              (tieAbsorbed ? tieAbsorbed.mirrorDropped : 0) +
              tieExtra.mirrorDropped +
              tieLinksResult.mirrorDropped,
          }),
          [
            ...((tieAbsorbed && tieAbsorbed.skipped) || []),
            ...tieSkippedPaths,
            ...tieExtra.failed,
            ...tieLinksResult.failed,
          ],
          ),
          tieLinksResult.mirrorFailed,
        );
      const blocksFailedPaths = [
        ...(plan.blocksFailedPaths || []),
        ...((outcome.blocks && outcome.blocks.failed) || []),
      ];
      // Cross-note daily cleanup lands after the dependent's own write and
      // is never rolled back (§13.10).
      const pomodoroDone = pomodoroPrep
        ? await finishProjectPomodoroCleanup(
            (snapshot, cleanup) =>
              this.writeDeferredPomodoroCleanup(snapshot, cleanup),
            pomodoroPrep.snapshot,
            pomodoroPrep.cleanup,
          )
        : { removed: 0, failed: false };
      if (!mirrorTouch && promotedTaskNotePaths.length > 0) {
        await navSettlePromotedTaskNotes(
          this,
          promotedTaskNotePaths,
          args.today || new Date(),
        );
      }
      const pomodoroNotice = dependencyPomodoroNotice(
        plan,
        pomodoroDone.removed,
        pomodoroDone.failed,
      );
      if (pomodoroNotice) {
        return Object.freeze({
          ok: true,
          reason: null,
          notice: tieNotice(
            withBlocksFollowUpNotice(
              withSubtreePassNotice(pomodoroNotice, outcome.subtree),
              blocksFailedPaths,
            ),
          ),
          subtree: outcome.subtree || null,
          tieLinks: tieLinksResult,
        });
      }
      if (outcome.subtree && subtreePassNoticeSuffix(outcome.subtree)) {
        return Object.freeze({
          ok: true,
          reason: null,
          notice: tieNotice(
            withBlocksFollowUpNotice(
              withSubtreePassNotice(
                outcome.notice || "⛓ Dependencies updated",
                outcome.subtree,
              ),
              blocksFailedPaths,
            ),
          ),
          subtree: outcome.subtree,
          tieLinks: tieLinksResult,
        });
      }
      return Object.freeze({
        ...outcome,
        notice: tieNotice(
          withBlocksFollowUpNotice(outcome.notice, blocksFailedPaths),
        ),
        tieLinks: tieLinksResult,
      });
    } catch (_error) {
      return Object.freeze({ ok: false, reason: "apply-failed" });
    }
  }

}
