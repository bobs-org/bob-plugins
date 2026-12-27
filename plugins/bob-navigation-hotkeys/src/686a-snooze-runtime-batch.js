// Counted / Task Card batch snooze runtime. Extends the snooze mixin before
// 690 copies it onto the plugin: resolve N targets, skip ineligible ones,
// plan through snoozeMutationPlanBatch, and commit once.

function snoozeBatchIdentityKey(resolution) {
  const identity = resolution && resolution.identity;
  if (!identity) return null;
  const route = snoozeRuntimeNormalizePath(identity.route || identity.path);
  const block = String(identity.block || identity.blockId || "");
  return route && block ? route + "#^" + block : null;
}

function snoozeBatchTargetTitle(resolution) {
  try {
    if (typeof snoozeCardTaskTitleForResolution === "function") {
      return snoozeCardTaskTitleForResolution(resolution);
    }
  } catch (_) {}
  const task = resolution && resolution.task;
  if (task && typeof task.displayText === "string" && task.displayText.trim() !== "") {
    return task.displayText.trim().slice(0, 80);
  }
  if (task && typeof task.target === "string" && task.target.trim() !== "") {
    const stem = task.target.split("/").pop() || task.target;
    return stem.trim().slice(0, 80) || "task";
  }
  return "task";
}

function snoozeBatchSkipEntry(resolution) {
  const refusal = resolution && resolution.refusal ? String(resolution.refusal) : "unavailable";
  const reason = (resolution && resolution.message)
    || SNOOZE_RUNTIME_REFUSAL_MESSAGES[refusal]
    || SNOOZE_RUNTIME_REFUSAL_MESSAGES.unavailable;
  return Object.freeze({
    title: snoozeBatchTargetTitle(resolution),
    reason,
    refusal,
  });
}

function snoozeBatchSharedDeparture(targets) {
  const live = (Array.isArray(targets) ? targets : []).filter((item) => item && item.kind === "live-link");
  if (live.length === 0) return null;
  const name = live[0] && typeof live[0].sourcePomodoro === "string" ? live[0].sourcePomodoro : null;
  if (!name) return null;
  return live.every((item) => item && item.sourcePomodoro === name) ? name : null;
}

if (typeof BobNavigationHotkeysSnoozeRuntimeMixin !== "undefined") {
  BobNavigationHotkeysSnoozeRuntimeMixin.prototype.resolveSnoozeBatchAtCursor = async function resolveSnoozeBatchAtCursor(editor, overrides) {
    const extra = overrides && typeof overrides === "object" ? overrides : {};
    const additionalCount = Math.max(0, Math.floor(Number(extra.additionalCount) || 0));
    const sourcePath = snoozeRuntimeNormalizePath(
      extra.sourcePath || "",
    );
    const sourceContents = editor && typeof editor.getValue === "function"
      ? String(editor.getValue() || "")
      : (typeof extra.sourceContents === "string" ? extra.sourceContents : null);
    if (sourceContents === null) return snoozeRuntimeRefusal("unavailable");
    let cursorLine = Number.isInteger(extra.cursorLine) ? extra.cursorLine : null;
    if (cursorLine === null) {
      try {
        const cursor = typeof getEditorCursor === "function"
          ? getEditorCursor(editor)
          : (editor && typeof editor.getCursor === "function" ? editor.getCursor() : null);
        cursorLine = cursor && Number.isInteger(cursor.line) ? cursor.line : null;
      } catch (_) {
        cursorLine = null;
      }
    }
    const explicit = Array.isArray(extra.explicitTargets) ? extra.explicitTargets : null;
    let discovered = [];
    if (explicit && explicit.length > 0) {
      discovered = explicit.map((item) => Object.freeze({
        line: item && Number.isInteger(item.line) ? item.line : null,
        rawLine: item && typeof item.rawLine === "string" ? item.rawLine : null,
        expectedIdentity: item && item.expectedIdentity ? item.expectedIdentity : null,
      }));
    } else {
      if (!Number.isInteger(cursorLine)) return snoozeRuntimeRefusal("not_on_task");
      const first = await this.resolveSnoozeAtCursor(editor, {
        sourcePath,
        sourceContents,
        cursorLine,
        dailyPath: extra.dailyPath,
        identities: extra.identities,
        tasks: extra.tasks,
      });
      if (additionalCount > 0 && first && first.ok === true && first.kind === "snoozed-row") {
        return snoozeRuntimeRefusal("counted_snoozed");
      }
      if (additionalCount <= 0) return first;
      let session = null;
      try {
        session = discoverCountedObsidianTaskTargets(sourceContents, cursorLine, additionalCount);
      } catch (_) {
        session = null;
      }
      if (session && session.valid === true && session.targets.length > 0) {
        discovered = session.targets.map((target) => Object.freeze({
          line: target.line,
          rawLine: target.rawLine,
          expectedIdentity: null,
        }));
      } else {
        let links = null;
        try {
          links = discoverLinkPickerTargets(sourceContents, cursorLine, additionalCount);
        } catch (_) {
          links = null;
        }
        if (links && links.valid === true && links.targets.length > 0) {
          discovered = links.targets.map((target) => Object.freeze({
            line: target.line,
            rawLine: target.rawLine,
            expectedIdentity: null,
          }));
        } else {
          return first || snoozeRuntimeRefusal("not_on_task");
        }
      }
    }
    if (discovered.length === 0) return snoozeRuntimeRefusal("missing_task");

    const eligible = [];
    const skipped = [];
    const seen = new Set();
    let firstRefusal = null;
    for (const target of discovered) {
      if (!target || !Number.isInteger(target.line)) {
        const refusal = snoozeRuntimeRefusal("missing_task");
        if (!firstRefusal) firstRefusal = refusal;
        skipped.push(snoozeBatchSkipEntry(refusal));
        continue;
      }
      const liveLine = String(sourceContents).split(/\r\n|\r|\n/)[target.line];
      if (typeof target.rawLine === "string" && liveLine !== target.rawLine) {
        return snoozeRuntimeRefusal("stale");
      }
      let resolved = await this.resolveSnoozeAtCursor(editor, {
        sourcePath,
        sourceContents,
        cursorLine: target.line,
        dailyPath: extra.dailyPath,
        identities: extra.identities,
        tasks: extra.tasks,
      });
      if (target.expectedIdentity && resolved && resolved.ok === true) {
        const identity = resolved.identity;
        const matches = identity
          && snoozeRuntimeNormalizePath(identity.route) === snoozeRuntimeNormalizePath(target.expectedIdentity.route)
          && String(identity.block || "") === String(target.expectedIdentity.block || "");
        if (!matches) return snoozeRuntimeRefusal("stale");
      }
      if (!resolved || resolved.ok !== true) {
        if (!firstRefusal) firstRefusal = resolved || snoozeRuntimeRefusal("unavailable");
        skipped.push(snoozeBatchSkipEntry(resolved || snoozeRuntimeRefusal("unavailable")));
        continue;
      }
      if (resolved.task) {
        const eligibility = snoozeRuntimeEligibility(resolved.task);
        if (eligibility) {
          const refused = snoozeRuntimeRefusal(eligibility);
          if (!firstRefusal) firstRefusal = refused;
          skipped.push(snoozeBatchSkipEntry({ ...refused, task: resolved.task }));
          continue;
        }
      }
      const key = snoozeBatchIdentityKey(resolved);
      if (key) {
        if (seen.has(key)) continue;
        seen.add(key);
      }
      eligible.push(resolved);
    }

    if (eligible.length === 0) {
      return firstRefusal || snoozeRuntimeRefusal("missing_task");
    }
    if (eligible.length === 1 && skipped.length === 0) {
      return eligible[0];
    }
    return Object.freeze({
      ok: true,
      kind: "batch",
      targets: Object.freeze(eligible.slice()),
      skipped: Object.freeze(skipped.slice()),
      sourcePath,
      departure: snoozeBatchSharedDeparture(eligible),
    });
  };

  BobNavigationHotkeysSnoozeRuntimeMixin.prototype.getSnoozeBatchCardFacts = async function getSnoozeBatchCardFacts(batch) {
    const targets = batch && Array.isArray(batch.targets) ? batch.targets : [];
    const first = targets[0] || null;
    const base = first && typeof this.getSnoozeCardFacts === "function"
      ? await this.getSnoozeCardFacts(first)
      : null;
    const provider = typeof this.getSnoozeFactsProvider === "function" ? this.getSnoozeFactsProvider() : null;
    const dailyPath = typeof this.currentSnoozeDailyPath === "function" ? this.currentSnoozeDailyPath() : "";
    let dailyContents = null;
    try {
      const file = dailyPath && this.app && this.app.vault && this.app.vault.getAbstractFileByPath(dailyPath);
      if (file) dailyContents = await this.readSnoozeRuntimeNote(dailyPath, file);
      if (dailyContents == null && file && this.app.vault.cachedRead) dailyContents = await this.app.vault.cachedRead(file);
    } catch (_) {
      dailyContents = null;
    }
    const contentsByPath = new Map();
    if (typeof dailyContents === "string" && dailyPath) contentsByPath.set(snoozeRuntimeNormalizePath(dailyPath), dailyContents);
    for (const resolution of targets) {
      const task = resolution && resolution.task;
      const taskPath = snoozeRuntimeNormalizePath(task && (task.path || task.route) || "");
      if (!taskPath || contentsByPath.has(taskPath)) continue;
      if (taskPath === snoozeRuntimeNormalizePath(dailyPath)) {
        contentsByPath.set(taskPath, dailyContents);
        continue;
      }
      try {
        const taskFile = this.app && this.app.vault && this.app.vault.getAbstractFileByPath(taskPath);
        let text = null;
        if (taskFile) {
          text = await this.readSnoozeRuntimeNote(taskPath, taskFile);
          if (text == null && this.app.vault.cachedRead) text = await this.app.vault.cachedRead(taskFile);
        }
        if (typeof text === "string") contentsByPath.set(taskPath, text);
      } catch (_) {}
    }
    const typeKeys = targets.map((item) => {
      const task = item && item.task;
      return String((task && (task.type_key || task.typeKey)) || "");
    });
    const sharedType = typeKeys.length > 0 && typeKeys.every((key) => key === typeKeys[0]);
    const destination = sharedType ? (base && base.destination) : null;
    const previewCounts = typeof dailyContents === "string" && provider && targets.length > 0
      ? (when) => {
        try {
          const planning = this.getSnoozePlanningAdapter();
          const stampLine = typeof this.getFreshnessStampLine === "function" ? this.getFreshnessStampLine() : undefined;
          const freshDateText = typeof this.getFreshnessDateText === "function" ? this.getFreshnessDateText() : (base && base.dateText);
          const clock = {
            date: base && base.dateText || undefined,
            now: Number.isInteger(base && base.nowMinutes)
              ? String(Math.floor(base.nowMinutes / 60)).padStart(2, "0") + ":" + String(base.nowMinutes % 60).padStart(2, "0")
              : undefined,
            zone: base && base.zone || undefined,
            nowInstant: new Date(),
            freshDateText: typeof freshDateText === "string" ? freshDateText : (base && base.dateText),
          };
          const planned = snoozeMutationPlanBatch({
            when,
            day: dailyContents,
            dailyPath,
            identities: targets.map((resolution) => {
              const identity = resolution.identity || {};
              const task = resolution.task || {};
              return {
                target: task.target,
                block: identity.block,
                blockId: identity.block,
                route: identity.route,
              };
            }),
            clock,
            nowInstant: clock.nowInstant,
            freshDateText: clock.freshDateText,
            stampLine,
            keepLine: freshnessUncountedKeepLine(this),
            planTargetTaskUpdate: planning ? planning.planTargetTaskUpdate.bind(planning) : undefined,
            targets: targets.map((resolution) => {
              const task = resolution.task || {};
              const taskPath = snoozeRuntimeNormalizePath(task.path || task.route);
              return {
                task: {
                  path: taskPath,
                  route: task.route || taskPath,
                  block: task.block || task.blockId || (resolution.identity && resolution.identity.block),
                  blockId: task.block || task.blockId || (resolution.identity && resolution.identity.block),
                  target: task.target == null ? "" : task.target,
                  status: task.status,
                  is_task: task.is_task,
                  is_event: task.is_event,
                  blocked: task.blocked,
                  contents: contentsByPath.get(taskPath) || dailyContents,
                  line: task.line,
                  link: task.link,
                  displayText: task.displayText,
                },
              };
            }),
          });
          if (!planned || planned.ok !== true) return null;
          const dailyPlan = (planned.plans || []).find((plan) => plan && snoozeRuntimeNormalizePath(plan.path) === snoozeRuntimeNormalizePath(dailyPath));
          if (!dailyPlan || typeof dailyPlan.postimage !== "string") return null;
          const postCounts = typeof provider.planCounts === "function" ? provider.planCounts(dailyPlan.postimage, dailyPath) : null;
          if (!postCounts || !Number.isInteger(postCounts.count) || !Number.isInteger(postCounts.cap)) return null;
          const forecastTargets = targets.map((resolution) => {
            const task = resolution.task || {};
            const identity = resolution.identity || {};
            const offClock = typeof provider.taskIsOffClock === "function"
              ? provider.taskIsOffClock(dailyContents, dailyPath, task.target || "", identity.block)
              : null;
            return {
              identity: {
                route: identity.route,
                block: identity.block,
                targets: [task.target, task.path, task.route],
              },
              onClock: typeof offClock === "boolean" ? !offClock : null,
            };
          });
          return snoozeCardForecastCounts({
            nowCount: postCounts.count,
            cap: postCounts.cap,
            identities: postCounts.identities,
            targets: forecastTargets,
          });
        } catch (_) {
          return null;
        }
      }
      : null;
    if (!base) {
      return buildSnoozeCardFacts({
        sourcePomodoro: batch && batch.departure,
        destination,
        previewCounts,
        wantCounts: true,
      });
    }
    return Object.freeze({
      ...base,
      sourcePomodoro: batch && batch.departure ? batch.departure : null,
      destination,
      previewCounts,
    });
  };

  BobNavigationHotkeysSnoozeRuntimeMixin.prototype.runSnoozeBatchCommit = async function runSnoozeBatchCommit(batch, run) {
    const options = run && typeof run === "object" ? run : {};
    if (!batch || batch.ok !== true || batch.kind !== "batch" || !Array.isArray(batch.targets) || batch.targets.length === 0) {
      return Object.freeze({
        ok: false,
        refusal: (batch && batch.refusal) || "unavailable",
        message: (batch && batch.message) || "Snooze is unavailable here",
      });
    }
    if (this.snoozeRuntimeInFlight === true) {
      return Object.freeze({ ok: false, refusal: "busy", message: "Snooze is already running; wait for it to finish" });
    }
    this.snoozeRuntimeInFlight = true;
    try {
      const now = options.now instanceof Date ? options.now : new Date();
      const open = options.io && typeof options.io.read === "function" ? options.io : null;
      const reader = open
        ? open.read
        : async (path) => await this.readSnoozeRuntimeNote(path, null);
      const dailyPath = snoozeRuntimeNormalizePath(options.dailyPath || (typeof this.currentSnoozeDailyPath === "function" ? this.currentSnoozeDailyPath() : ""));
      if (!dailyPath) return Object.freeze({ ok: false, refusal: "unavailable", message: "Today's daily note is unknown; try again" });
      let day = typeof options.dailyContents === "string" ? options.dailyContents : null;
      try {
        if (day === null) day = await reader(dailyPath);
      } catch (_) {
        return Object.freeze({ ok: false, refusal: "stale", message: SNOOZE_RUNTIME_REFUSAL_MESSAGES.stale });
      }
      if (day === null) return Object.freeze({ ok: false, refusal: "stale", message: SNOOZE_RUNTIME_REFUSAL_MESSAGES.stale });
      const freshnessStamp = typeof this.getFreshnessStampLine === "function" ? this.getFreshnessStampLine() : undefined;
      const freshDateText = (() => {
        try {
          if (typeof this.getFreshnessDateText === "function") return this.getFreshnessDateText();
        } catch (_) {}
        return undefined;
      })();
      const dayText = typeof options.dayText === "string" && /^\d{4}-\d{2}-\d{2}$/.test(options.dayText)
        ? options.dayText
        : (typeof freshDateText === "string" ? freshDateText : null);
      if (dayText) {
        const todayText = (() => {
          try {
            if (typeof this.getFreshnessDateText === "function") return this.getFreshnessDateText();
          } catch (_) {
            return null;
          }
          return null;
        })();
        if (todayText && todayText !== dayText) {
          return Object.freeze({ ok: false, refusal: "day_changed", message: SNOOZE_RUNTIME_REFUSAL_MESSAGES.day_changed });
        }
      }
      const adapter = typeof options.planTargetTaskUpdate === "function"
        ? { planTargetTaskUpdate: options.planTargetTaskUpdate }
        : this.getSnoozePlanningAdapter();
      const clock = options.clock && typeof options.clock === "object" ? options.clock : {
        date: dayText || undefined,
        now: options.nowText,
        zone: options.zone,
        nowInstant: now,
        freshDateText: typeof freshDateText === "string" ? freshDateText : dayText,
      };
      const contentsByPath = new Map();
      contentsByPath.set(dailyPath, day);
      const plannerTargets = [];
      for (const resolution of batch.targets) {
        const task = resolution && resolution.task && typeof resolution.task === "object" ? resolution.task : {};
        const taskPath = snoozeRuntimeNormalizePath(task.path || task.route || resolution.sourcePath);
        if (taskPath && taskPath !== dailyPath && !contentsByPath.has(taskPath)) {
          let text = null;
          try {
            text = typeof options.taskContentsByPath === "object" && options.taskContentsByPath && typeof options.taskContentsByPath[taskPath] === "string"
              ? options.taskContentsByPath[taskPath]
              : await reader(taskPath);
          } catch (_) {
            text = null;
          }
          if (text === null) {
            return Object.freeze({ ok: false, refusal: "stale", message: SNOOZE_RUNTIME_REFUSAL_MESSAGES.stale });
          }
          contentsByPath.set(taskPath, text);
        }
        const contents = taskPath === dailyPath || !taskPath ? day : contentsByPath.get(taskPath);
        plannerTargets.push({
          task: {
            path: taskPath,
            route: task.route || taskPath,
            block: task.block || task.blockId || (resolution.identity && resolution.identity.block) || "",
            blockId: task.block || task.blockId || (resolution.identity && resolution.identity.block) || "",
            target: task.target == null ? "" : task.target,
            status: task.status,
            is_task: task.is_task,
            is_event: task.is_event,
            blocked: task.blocked,
            contents,
            line: task.line,
            link: task.link,
            displayText: task.displayText,
          },
        });
      }
      let planned = null;
      try {
        planned = snoozeMutationPlanBatch({
          when: options.when,
          day,
          dailyPath,
          identities: options.extraIdentities || options.identities || [],
          clock,
          nowInstant: now,
          freshDateText: typeof freshDateText === "string" ? freshDateText : (dayText || undefined),
          stampLine: freshnessStamp,
          keepLine: freshnessUncountedKeepLine(this),
          planTargetTaskUpdate: adapter ? adapter.planTargetTaskUpdate.bind(adapter) : undefined,
          targets: plannerTargets,
        });
      } catch (_) {
        planned = null;
      }
      if (!planned || planned.ok !== true) {
        const refusal = (planned && planned.refusal) || "unavailable";
        const failed = planned && planned.failedTarget;
        const title = snoozeBatchTargetTitle({ task: failed });
        const reason = SNOOZE_RUNTIME_REFUSAL_MESSAGES[refusal] || "Snooze cannot be made here";
        return Object.freeze({
          ok: false,
          refusal,
          failedTarget: failed || null,
          message: title + ": " + reason + "; no tasks were snoozed",
        });
      }
      const committed = await this.commitSnoozePlans(planned.plans, open);
      if (!committed.ok) {
        return Object.freeze({ ok: false, refusal: committed.reason || "write", message: committed.message || "A snooze write failed; no tasks were updated" });
      }
      await this.refreshSnoozeRuntimeConsumers({ now });
      if (options.advanceReview) {
        try {
          if (typeof this.advanceReviewWalkAfterAnswer === "function") {
            await this.advanceReviewWalkAfterAnswer({
              anchor: options.advanceReview.anchor || null,
              preamble: options.advanceReview.preamble || "",
            });
          }
        } catch (_) {}
      }
      return Object.freeze({
        ok: true,
        wrote: committed.wrote,
        operations: planned.operations || null,
        skipped: Array.isArray(batch.skipped) ? batch.skipped.length : 0,
      });
    } finally {
      this.snoozeRuntimeInFlight = false;
    }
  };
}
