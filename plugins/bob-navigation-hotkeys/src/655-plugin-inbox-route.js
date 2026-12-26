// Inbox routing core (route-core): the plugin side of inbox routing. Owns
// the shared move plan-and-write core (Ctrl+Shift+M keeps its park, focus,
// and notice in `650-plugin-move-commit.js`), the inbox-note classifier,
// the route prompt, and the routed move commit. `promptInboxRoute` and
// `commitInboxRoute` never throw and never reject: every failure resolves
// to a cancel or a structured `{ ok: false }` result with nothing written.
function gestureRetypeExtractTaskBlockId(rawLine) {
  const text = String(rawLine || "");
  const match = /\^([A-Za-z0-9-]+)\s*$/.exec(text);
  return match ? match[1] : null;
}

function gestureRetypeFindTaskLineByBlockId(content, blockId) {
  const lines = splitMarkdownContent(String(content || "")).lines;
  const matches = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = String(lines[index] || "");
    if (!isOpenObsidianTaskLine(line) || !line.includes("#task")) continue;
    if (gestureRetypeExtractTaskBlockId(line) === blockId) {
      matches.push({ line: index, rawLine: line });
    }
  }
  return matches.length === 1 ? matches[0] : null;
}

// A question whose type comes only from its note would take the destination's
// type when it moves. `(line, sourceLine)` returns the moved line with that
// type written on it; every other line comes back as it is.
function noteMoveQuestionTypePin(api, options) {
  if (!api || typeof api.effectiveTypeFor !== "function" || typeof api.setTaskTheme !== "function") {
    return null;
  }
  const { sourcePath, sourceContent, destinationPath } = options;
  return (line, sourceLine) => {
    try {
      if (!line.includes("#task") || api.taskThemeOf(line)?.state !== "none") return line;
      const effective = (path, number, text) =>
        api.effectiveTypeFor({ path, line: number, text, asIfOpen: true });
      const before = effective(sourcePath, sourceLine + 1, sourceContent);
      if (before?.question !== true || effective(destinationPath, 1, line)?.question === true) return line;
      const pinned = api.setTaskTheme(line, before.theme.name);
      return typeof pinned === "string" ? pinned : line;
    } catch (_error) {
      return line;
    }
  };
}

function planNoteMoveLedgerRelocation(plugin, options = {}) {
  const sourcePath = normalizeVaultRelativePath(options.sourcePath);
  const destinationPath = normalizeVaultRelativePath(options.destinationPath);
  const sourceContent = String(options.sourceContent || "");
  const targets = Array.isArray(options.targets) ? options.targets : [];
  const snapshots = options.snapshots instanceof Map ? options.snapshots : new Map();
  const plan = options.plan && typeof options.plan === "object" ? options.plan : null;
  const dailyEdits = new Map();
  const relocated = [];
  if (!sourcePath || !destinationPath || !plan || !plan.changes) {
    return { dailyEdits, relocated };
  }
  let api = null;
  try {
    api = getNavigationPomodoroThemesApi(plugin && plugin.app);
  } catch (_error) {
    api = null;
  }
  if (!api || typeof api.taskThemeOf !== "function" || typeof api.effectiveTypeFor !== "function" || typeof api.planRelocation !== "function") {
    return { dailyEdits, relocated };
  }
  const destAfter = plan.changes.get(destinationPath);
  const destContent = destAfter ? String(destAfter.after || "") : String(snapshots.get(destinationPath) || "");
  // Post-move daily contents: snapshots overridden by plan postimages.
  const postMove = new Map(snapshots);
  if (plan.changes instanceof Map) {
    for (const [path, change] of plan.changes.entries()) {
      if (change && typeof change.after === "string") postMove.set(path, change.after);
    }
  }
  const resolveTargetPath = taskCardTypeLinkTargetPathResolver(plugin);
  for (const target of targets) {
    const sourceLine = Number.isInteger(target && target.line) ? target.line : -1;
    const rawLine = typeof target.rawLine === "string" ? target.rawLine : String((splitMarkdownContent(sourceContent).lines[sourceLine] || ""));
    if (!rawLine || !isOpenObsidianTaskLine(rawLine)) continue;
    const blockId = gestureRetypeExtractTaskBlockId(rawLine);
    if (!blockId) continue;
    let field = null;
    try {
      field = api.taskThemeOf(rawLine);
    } catch (_error) {
      field = null;
    }
    if (!field || field.state !== "none") continue;
    let sourceEffective = null;
    let destEffective = null;
    try {
      sourceEffective = api.effectiveTypeFor({ path: sourcePath, line: sourceLine + 1, text: sourceContent });
    } catch (_error) {
      sourceEffective = null;
    }
    const destFound = gestureRetypeFindTaskLineByBlockId(destContent, blockId);
    if (!destFound) continue;
    try {
      destEffective = api.effectiveTypeFor({ path: destinationPath, line: destFound.line + 1, text: destContent });
    } catch (_error) {
      destEffective = null;
    }
    const newType = gestureRetypeMoveShouldRelocate(field, sourceEffective, destEffective);
    if (!newType) continue;
    // Find live link across post-move notes.
    let live = null;
    let livePath = null;
    let liveContent = null;
    for (const [path, content] of postMove.entries()) {
      let built = null;
      try {
        built = taskCardTypeLedgerEntries(String(content || ""));
      } catch (_error) {
        built = null;
      }
      if (!built || !Array.isArray(built.details)) continue;
      let found = null;
      try {
        found = taskCardTypeFindLiveLink(
          built.details,
          { path: destinationPath, blockId },
          path,
          resolveTargetPath,
        );
      } catch (_error) {
        found = null;
      }
      if (!found || found.multiple === true) {
        if (found && found.multiple === true) {
          live = null;
          livePath = null;
          break;
        }
        continue;
      }
      if (live) {
        live = null;
        livePath = null;
        break;
      }
      live = { built, found };
      livePath = path;
      liveContent = String(content || "");
    }
    if (!live || !livePath) continue;
    // Apply any prior daily edits for this path in this loop.
    if (dailyEdits.has(livePath)) {
      liveContent = dailyEdits.get(livePath).after;
      try {
        const rebuilt = taskCardTypeLedgerEntries(liveContent);
        const refound = taskCardTypeFindLiveLink(
          rebuilt.details,
          { path: destinationPath, blockId },
          livePath,
          resolveTargetPath,
        );
        if (!refound || refound.multiple === true) continue;
        live = { built: rebuilt, found: refound };
      } catch (_error) {
        continue;
      }
    }
    let relocation = null;
    try {
      relocation = api.planRelocation({
        entries: live.built.entries,
        liveLink: live.found.entryIndex,
        typeKey: newType.key,
        typeName: newType.name,
      });
    } catch (_error) {
      relocation = null;
    }
    if (!relocation || relocation.kind === "unchanged") continue;
    let applied = null;
    try {
      applied = taskCardTypeApplyLedgerEdit(liveContent, relocation, live.found, live.built.details);
    } catch (_error) {
      applied = null;
    }
    if (!applied || applied.valid !== true || applied.after === liveContent) continue;
    const before = snapshots.get(livePath);
    if (typeof before !== "string") continue;
    // If daily already has a repair edit in plan.changes, keep its before.
    const existing = plan.changes.get(livePath);
    const baseBefore = existing && typeof existing.before === "string" ? existing.before : before;
    dailyEdits.set(livePath, Object.freeze({ before: baseBefore, after: applied.after }));
    postMove.set(livePath, applied.after);
    const sourceEntry = live.built.entries[live.found.entryIndex];
    relocated.push(Object.freeze({
      route: destinationPath.replace(/\.md$/, ""),
      blockId,
      from: sourceEntry && typeof sourceEntry.name === "string" ? sourceEntry.name : null,
      to: relocation.newName || relocation.name || newType.name,
      type: newType.name,
    }));
  }
  return { dailyEdits, relocated };
}

class BobNavigationHotkeysInboxRouteMixin {

  // Shared move plan-and-write core: snapshots the vault, plans with
  // `planTaskMoveAcrossFiles`, writes destination, auxiliary, then source
  // with rollback, and leaves the source editor on `nextSourceLine`.
  // Returns `{ ok: true, plan, destinationFile, destinationName,
  // nextSourceLine }` or `{ ok: false, reason }` where `reason` is the exact
  // user-facing notice text. Never parks the walk and never opens or
  // focuses the destination; callers own settle and navigation.
  async planAndWriteTaskMoveFiles(options = {}) {
    const sourcePath = normalizeVaultRelativePath(options.sourcePath);
    const destinationPath = normalizeVaultRelativePath(options.destinationPath);
    const sourceContent = String(options.sourceContent || "");
    const targets = Array.isArray(options.targets) ? options.targets : [];
    const editor =
      options.editor && typeof options.editor.getValue === "function"
        ? options.editor
        : null;
    const cursor = options.cursor && typeof options.cursor === "object"
      ? options.cursor
      : { line: 0, ch: 0 };
    if (!sourcePath || !destinationPath) {
      return { ok: false, reason: "Task move source and destination are invalid" };
    }
    if (
      destinationPath === sourcePath ||
      TASK_MOVE_TEMPLATE_PATHS.has(destinationPath)
    ) {
      return { ok: false, reason: "Selected task destination is not eligible" };
    }
    if (editor && String(editor.getValue() || "") !== sourceContent) {
      return { ok: false, reason: "A selected task changed while the destination picker was open" };
    }

    const vault = this.app && this.app.vault;
    if (
      !vault ||
      typeof vault.getMarkdownFiles !== "function" ||
      typeof vault.process !== "function"
    ) {
      return { ok: false, reason: "Vault content updates are unavailable" };
    }

    const snapshots = new Map();
    const filesByPath = new Map();
    try {
      for (const file of vault.getMarkdownFiles()) {
        if (!this.isMarkdownFile(file)) {
          continue;
        }
        const snapshot = await this.getTaskMoveFileSnapshot(file);
        snapshots.set(file.path, snapshot.content);
        filesByPath.set(file.path, file);
      }
    } catch (error) {
      return { ok: false, reason: "Could not read every affected note; nothing was moved" };
    }
    const destinationFile = filesByPath.get(destinationPath) || null;
    if (!this.isMarkdownFile(destinationFile)) {
      return { ok: false, reason: "Source task note is no longer active; nothing was moved" };
    }
    if (
      snapshots.get(sourcePath) !== sourceContent ||
      !snapshots.has(destinationPath)
    ) {
      return { ok: false, reason: "Task move source or destination changed; nothing was moved" };
    }

    const destinationContent = snapshots.get(destinationPath);
    const otherContents = new Map(snapshots);
    otherContents.delete(sourcePath);
    otherContents.delete(destinationPath);
    const today = new Date();
    let recoveryIndex = null;
    const selectedRanges = buildTaskMoveRanges(sourceContent, targets);
    const movingTaggedResidents =
      selectedRanges.valid &&
      selectedRanges.ranges.some((range) =>
        range.lines.some((line) => taskHasProjectBlockedTag(line)),
      );
    if (movingTaggedResidents) {
      const files = Array.from(snapshots, ([path, content]) => ({
        path,
        content: path === sourcePath ? sourceContent : content,
      }));
      recoveryIndex = buildScheduledRecoveryIndex(
        files,
        await readTasksStatusRegistry(this.app),
        today,
      );
    }
    const freshness =
      typeof this.getFreshnessApi === "function"
        ? this.getFreshnessApi()
        : null;
    const dailyPath = scheduledRecoveryDailyPaths(
      Array.from(snapshots, ([path, content]) => ({ path, content })),
      today,
    ).current;
    const plan = planTaskMoveAcrossFiles({
      sourcePath,
      destinationPath,
      sourceContent,
      destinationContent,
      otherContents,
      targets,
      stampLine: this.getFreshnessStampLine(),
      freshDateText: this.getFreshnessDateText(),
      today,
      recoveryIndex,
      markUnblockedLine:
        freshness && typeof freshness.markUnblockedLine === "function"
          ? freshness.markUnblockedLine
          : null,
      noteIndex: createScheduledRecoveryNoteIndex(
        Array.from(snapshots, ([path, content]) => ({ path, content })),
      ),
      dailyPath,
      pinTaskType: noteMoveQuestionTypePin(getNavigationPomodoroThemesApi(this.app), {
        sourcePath,
        sourceContent,
        destinationPath,
      }),
    });
    if (!plan.valid) {
      return { ok: false, reason: `${plan.error}; nothing was moved` };
    }

    // gesture-retype: note moves relocate the live link when the inherited
    // type changes (D8). A task with an explicit field keeps its type.
    let noteMoveRelocated = [];
    try {
      const relocation = planNoteMoveLedgerRelocation.call(this, {
        sourcePath,
        destinationPath,
        sourceContent,
        targets,
        snapshots,
        plan,
      });
      if (relocation && relocation.dailyEdits && relocation.dailyEdits.size > 0) {
        for (const [dailyPath, edit] of relocation.dailyEdits.entries()) {
          const existing = plan.changes.get(dailyPath);
          if (existing) {
            plan.changes.set(
              dailyPath,
              Object.freeze({ before: existing.before, after: edit.after }),
            );
          } else {
            const before = snapshots.get(dailyPath);
            if (typeof before === "string") {
              plan.changes.set(
                dailyPath,
                Object.freeze({ before, after: edit.after }),
              );
            }
          }
        }
        noteMoveRelocated = relocation.relocated || [];
      }
    } catch (_error) {
      noteMoveRelocated = [];
    }

    if (plan.pomodoroCleanup && plan.pomodoroCleanupPath) {
      const dailyPath = normalizeVaultRelativePath(plan.pomodoroCleanupPath);
      const dailyChange = plan.changes.get(dailyPath);
      if (dailyChange && plan.pomodoroCleanup.changed) {
        const agreedCleanup = await agreeDeferredPomodoroLinkCleanup(
          getNavigationPomodoroThemesApi(this.app),
          dailyPath,
          { ...plan.pomodoroCleanup, content: dailyChange.after },
        );
        if (agreedCleanup.content !== dailyChange.after) {
          plan.changes.set(dailyPath, Object.freeze({
            before: dailyChange.before,
            after: agreedCleanup.content,
          }));
        }
      }
    }

    // Settle only after the move plus ledger cleanup and type relocation have
    // produced their complete postimages. Keep one local date for every note.
    const settleToday = formatProjectTaskCreatedDate(today);
    const settledChanges = prepareNavSettledChangeMap(this, plan.changes, {
      today: settleToday,
      dailyPath,
    });
    if (settledChanges.size !== plan.changes.size) {
      return { ok: false, reason: "Could not prepare task move notes; nothing was moved" };
    }
    const auxiliaryPaths = Array.from(plan.changes.keys())
      .filter(
        (path) =>
          path !== destinationPath && path !== sourcePath,
      )
      .sort();
    const writeOrder = [
      destinationPath,
      ...auxiliaryPaths,
      sourcePath,
    ];
    const sessionLike = {
      sourcePath,
      editor,
      settleNav: true,
      settleToday,
      dailyPath,
    };
    const written = [];
    try {
      for (const path of writeOrder) {
        const change = settledChanges.get(path);
        if (!change || change.before === change.after) {
          continue;
        }
        if (
          path === sourcePath &&
          editor &&
          (this.getActiveMarkdownView?.()?.editor !== editor ||
            String(editor.getValue() || "") !== change.before)
        ) {
          throw new Error("Source editor changed before final removal");
        }
        const file = filesByPath.get(path);
        if (!this.isMarkdownFile(file)) {
          throw new Error(`Affected Markdown file disappeared: ${path}`);
        }
        written.push(
          await this.writeTaskMoveChange(
            path,
            change,
            file,
            sessionLike,
            null,
          ),
        );
      }
    } catch (error) {
      if (
        error &&
        error.taskMoveAppliedEntry &&
        !written.some((entry) => entry.path === error.taskMoveAppliedEntry.path)
      ) {
        written.push(error.taskMoveAppliedEntry);
      }
      const failedRollbacks = await this.rollbackTaskMoveChanges(written);
      if (failedRollbacks.length > 0) {
        return {
          ok: false,
          reason: `Task move could not finish; recoverable duplicates may need repair in ${failedRollbacks.join(", ")}`,
        };
      }
      return {
        ok: false,
        reason: "Task move failed; completed writes were rolled back and source tasks were retained",
      };
    }

    const destinationRecord = written.find((entry) => entry.path === destinationPath);
    const destinationContents = destinationRecord
      ? destinationRecord.change.after
      : String(settledChanges.get(destinationPath).after || "");
    const destinationAnchor = navResolveSettledTaskAnchor(destinationContents, {
      path: destinationPath,
      line: plan.destinationLine + 1,
      blockId: plan.destinationBlockId,
      text: plan.destinationAnchorText,
    });
    if (!destinationAnchor) {
      const failedRollbacks = await this.rollbackTaskMoveChanges(written);
      return {
        ok: false,
        reason: failedRollbacks.length > 0
          ? `Task move anchor could not be resolved; review ${failedRollbacks.join(", ")}`
          : "Task move anchor could not be resolved; completed writes were rolled back",
      };
    }
    const sourceRecord = written.find((entry) => entry.path === sourcePath);
    const sourceChange = settledChanges.get(sourcePath);
    const sourceContents = sourceRecord
      ? sourceRecord.change.after
      : String(sourceChange.after || "");
    const sourceLines = splitMarkdownContent(sourceContents).lines;
    const mappedSourceLine = navMapSettledOneBasedLine(
      sourceChange.lineMap,
      plan.nextSourceLine + 1,
    ) - 1;
    const sourceLine = sourceRecord && sourceRecord.settleOutcome &&
      sourceRecord.settleOutcome.cursor &&
      Number.isInteger(sourceRecord.settleOutcome.cursor.line)
      ? sourceRecord.settleOutcome.cursor.line
      : mappedSourceLine;
    const finalCursor = {
      line: Math.max(0, Math.min(sourceLine, Math.max(sourceLines.length - 1, 0))),
      ch: Math.min(
        Math.max(numericOrDefault(cursor.ch, 0), 0),
        String(sourceLines[Math.max(0, Math.min(sourceLine, Math.max(sourceLines.length - 1, 0)))] || "").length,
      ),
    };
    const finalChanges = new Map();
    for (const [path, change] of settledChanges.entries()) {
      const record = written.find((entry) => entry.path === path);
      finalChanges.set(path, Object.freeze({
        before: change.before,
        after: record ? record.change.after : change.after,
      }));
    }
    const finalPlan = Object.freeze({
      ...plan,
      changes: finalChanges,
      nextSourceLine: finalCursor.line,
      destinationLine: destinationAnchor.line - 1,
      destinationAnchorText: destinationAnchor.text,
      destinationBlockId: destinationAnchor.blockId,
    });

    const destinationName =
      destinationFile.basename ||
      getVaultPathBasenameWithoutExtension(destinationFile.path);
    return {
      ok: true,
      reason: null,
      plan: finalPlan,
      destinationFile,
      destinationName,
      nextSourceLine: finalCursor.line,
      finalCursor,
      destinationAnchor,
      relocated: noteMoveRelocated,
    };
  }

  // The Markdown file at a cleaned vault path, or null. Cards ask about
  // hundreds of paths per gesture, so this looks the path up directly and
  // scans the vault only when it has no lookup. Never cached.
  findInboxRouteFile(normalized) {
    const vault = this.app && this.app.vault;
    if (!vault) {
      return null;
    }
    if (typeof vault.getAbstractFileByPath === "function") {
      const file = vault.getAbstractFileByPath(normalized);
      return this.isMarkdownFile(file) &&
        normalizeVaultRelativePath(file.path) === normalized
        ? file
        : null;
    }
    const files =
      typeof vault.getMarkdownFiles === "function" ? vault.getMarkdownFiles() : [];
    return (
      files.find(
        (file) => normalizeVaultRelativePath(file && file.path) === normalized,
      ) || null
    );
  }

  // Sync, never throws: is this vault path an inbox note?
  isInboxNotePath(path) {
    try {
      const normalized = normalizeVaultRelativePath(path);
      if (!normalized) {
        return false;
      }
      if (normalized === INBOX_NOTE_PATH) {
        return true;
      }
      const inboxFile = this.findInboxRouteFile(INBOX_NOTE_PATH);
      if (!inboxFile) {
        return false;
      }
      const file = this.findInboxRouteFile(normalized);
      if (!file) {
        return false;
      }
      const frontmatter =
        this.app &&
        this.app.metadataCache &&
        typeof this.app.metadataCache.getFileCache === "function"
          ? this.app.metadataCache.getFileCache(file)?.frontmatter
          : null;
      return (
        classifyInboxNote({ path: normalized, frontmatter }, inboxFile, (fm) => {
          try {
            return this.frontmatterFieldPointsToFile(
              fm,
              "parent",
              inboxFile,
              normalized,
            );
          } catch (error) {
            return false;
          }
        }) === true
      );
    } catch (error) {
      return false;
    }
  }

  // Open the route picker for one inbox task (or counted run). Resolves
  // `{ kind: "move", path, name }`, `{ kind: "stay" }` (apply in place), or
  // `{ kind: "cancel" }` (nothing written). `suspend` is an optional
  // `{ hide(), restore(), isAlive?() }` pair the Task Card passes in while
  // the picker suspends its modal. Never rejects.
  async promptInboxRoute(request = {}) {
    try {
      const editor =
        request.editor && typeof request.editor.getValue === "function"
          ? request.editor
          : null;
      const sourcePath = normalizeVaultRelativePath(
        request.sourcePath ?? request.path,
      );
      if (!editor || !sourcePath) {
        return { kind: "cancel" };
      }
      const startLine = Number.isInteger(request.startLine)
        ? request.startLine
        : Number.isInteger(request.line)
          ? request.line
          : null;
      if (startLine === null) {
        return { kind: "cancel" };
      }
      const additionalRaw =
        request.additionalTaskCount ??
        (Number.isInteger(request.count) ? request.count - 1 : 0);
      const additionalTaskCount = Math.max(
        0,
        Math.floor(numericOrDefault(additionalRaw, 0)),
      );
      const count = additionalTaskCount + 1;
      const actionLabel = formatInboxRouteActionLabel(request.actionLabel);
      const suspend =
        request.suspend && typeof request.suspend === "object"
          ? request.suspend
          : null;
      if (suspend && typeof suspend.isAlive === "function") {
        let alive = true;
        try {
          alive = suspend.isAlive() !== false;
        } catch (error) {
          alive = false;
        }
        if (!alive) {
          return { kind: "cancel" };
        }
      }
      const active = this.activeTaskMoveDestinationPicker;
      if (this.taskMoveDestinationPickerOpening) {
        return { kind: "cancel" };
      }
      if (active) {
        if (!isStaleRegisteredPicker(active)) {
          return { kind: "cancel" };
        }
        try {
          active.close();
        } catch (error) {
          // A stale picker never blocks routing.
        }
        if (this.activeTaskMoveDestinationPicker === active) {
          this.activeTaskMoveDestinationPicker = null;
        }
      }
      if (this.isInboxNotePath(sourcePath) !== true) {
        return { kind: "cancel" };
      }
      const sourceContent = String(editor.getValue() || "");
      const discovery = discoverMovableObsidianTaskTargets(
        sourceContent,
        startLine,
        additionalTaskCount,
      );
      const firstLine =
        discovery.valid && discovery.targets.length > 0
          ? discovery.targets[0].rawLine
          : String(splitMarkdownContent(sourceContent).lines[startLine] || "");
      const taskText = cleanTaskDisplayText(firstLine);
      const inboxName = getVaultPathBasenameWithoutExtension(sourcePath);
      const vault = this.app && this.app.vault;
      const markdownFiles =
        vault && typeof vault.getMarkdownFiles === "function"
          ? vault.getMarkdownFiles()
          : [];
      const destinationCandidates = collectTaskMoveDestinations(
        markdownFiles,
        sourcePath,
        (file) => getFileChildNoteInfo(this.app, file, new Date()),
      );
      const destinations = filterInboxRouteDestinations(
        destinationCandidates,
        (path) => this.isInboxNotePath(path),
        sourcePath,
      );
      const reserved =
        request.reservedBlockIds instanceof Set
          ? request.reservedBlockIds
          : new Set(request.reservedBlockIds || []);
      const picker = new InboxRoutePickerModal(this.app, this, {
        destinations,
        inboxName,
        taskText,
        count,
        actionLabel,
        cancelLabel: request.cancelLabel,
        preflight: async (file) => {
          try {
            const liveContent = String(editor.getValue() || "");
            const live = discoverMovableObsidianTaskTargets(
              liveContent,
              startLine,
              additionalTaskCount,
            );
            if (!live.valid) {
              return { ok: false, reason: live.error };
            }
            const snapshot = await this.getTaskMoveFileSnapshot(file);
            return preflightInboxRoute({
              sourcePath,
              sourceContent: liveContent,
              destinationPath: file.path,
              destinationContent: snapshot.content,
              targets: live.targets,
              reservedBlockIds: reserved,
            });
          } catch (error) {
            return { ok: false, reason: "Route preflight failed" };
          }
        },
      });
      this.activeTaskMoveDestinationPicker = picker;
      if (suspend && typeof suspend.hide === "function") {
        try {
          suspend.hide();
        } catch (error) {
          // Suspension is visual only; the route still prompts.
        }
      }
      try {
        picker.open();
      } catch (error) {
        if (this.activeTaskMoveDestinationPicker === picker) {
          this.activeTaskMoveDestinationPicker = null;
        }
        if (suspend && typeof suspend.restore === "function") {
          try {
            suspend.restore();
          } catch (ignoredError) {
            // Restore is best-effort after a failed open.
          }
        }
        return { kind: "cancel" };
      }
      let outcome = null;
      try {
        outcome = await picker.waitForRoute();
      } catch (error) {
        outcome = { kind: "cancel" };
      }
      if (suspend && typeof suspend.restore === "function") {
        try {
          suspend.restore();
        } catch (error) {
          // Restore is best-effort after the route resolves.
        }
      }
      if (outcome && outcome.kind === "stay") {
        return { kind: "stay" };
      }
      if (outcome && outcome.kind === "move" && outcome.file) {
        const file = outcome.file;
        return {
          kind: "move",
          path: file.path,
          name:
            file.basename ||
            getVaultPathBasenameWithoutExtension(file.path),
        };
      }
      return { kind: "cancel" };
    } catch (error) {
      return { kind: "cancel" };
    }
  }

  // Routed move commit: re-reads the live editor, re-finds the routed tasks
  // by identity against the pre-gesture `expected`
  // (`captureInboxRouteExpected` rows), and moves them with the shared
  // core. The action's write can regroup a task under a new status heading,
  // so relocation searches by block ID (then unique task text) instead of
  // the pre-write line. Unlike Ctrl+Shift+M, a routed move does not focus
  // the destination or park the walk; the cursor stays in the inbox note on
  // the line the move leaves it on. Resolves `{ ok, count, destinationName,
  // destinationPath, notice, handledRefs, reason? }` and never throws.
  // `handledRefs` are the routed rows' pre-gesture `{ path, line, raw }`.
  async commitInboxRoute(request = {}) {
    const inboxNameFor = (sourcePath) =>
      getVaultPathBasenameWithoutExtension(sourcePath) || "inbox";
    const fail = (reason, sourcePath, destinationPath) => {
      const inboxName = sourcePath ? inboxNameFor(sourcePath) : "inbox";
      const text = String(reason || "Inbox route failed; nothing was moved");
      return Object.freeze({
        ok: false,
        count: 0,
        destinationName: "",
        destinationPath: String(destinationPath || ""),
        notice: `Not moved: ${text} · still in ${inboxName}`,
        handledRefs: Object.freeze([]),
        reason: text,
      });
    };
    try {
      const editor =
        request.editor && typeof request.editor.getValue === "function"
          ? request.editor
          : null;
      const sourcePath = normalizeVaultRelativePath(
        request.sourcePath ?? request.path,
      );
      const destinationPath = normalizeVaultRelativePath(
        request.destinationPath ?? (request.destination && request.destination.path),
      );
      const expected = Array.isArray(request.expected) ? request.expected : [];
      if (!editor || !sourcePath || !destinationPath || expected.length === 0) {
        return fail(
          "Routed tasks could not be verified; nothing was moved",
          sourcePath,
          destinationPath,
        );
      }
      const startLine = Number.isInteger(request.startLine)
        ? request.startLine
        : Number.isInteger(request.line)
          ? request.line
          : null;
      if (startLine === null) {
        return fail(
          "Routed tasks could not be verified; nothing was moved",
          sourcePath,
          destinationPath,
        );
      }
      const liveContent = String(editor.getValue() || "");
      const relocation = relocateInboxRouteTargets(liveContent, expected);
      if (!relocation.valid) {
        return fail(
          relocation.reason === "ambiguous"
            ? "Routed task matches more than one inbox task; nothing was moved"
            : "Routed tasks changed; nothing was moved",
          sourcePath,
          destinationPath,
        );
      }
      let cursor = null;
      try {
        cursor =
          typeof editor.getCursor === "function"
            ? normalizePosition(editor.getCursor())
            : getEditorCursor(editor);
      } catch (error) {
        cursor = null;
      }
      const result = await this.planAndWriteTaskMoveFiles({
        sourcePath,
        sourceContent: liveContent,
        editor,
        cursor: cursor || { line: startLine, ch: 0 },
        targets: relocation.targets,
        destinationPath,
      });
      if (!result || result.ok !== true) {
        return fail(
          (result && result.reason) || "Task move failed; nothing was moved",
          sourcePath,
          destinationPath,
        );
      }
      const count = relocation.targets.length;
      const handledRefs = Object.freeze(
        expected
          .filter(
            (entry) =>
              entry &&
              Number.isInteger(entry.line) &&
              typeof entry.raw === "string",
          )
          .map((entry) =>
            Object.freeze({
              path: sourcePath,
              line: entry.line,
              raw: entry.raw,
            }),
          ),
      );
      return Object.freeze({
        ok: true,
        count,
        destinationName: result.destinationName,
        destinationPath,
        destinationAnchor: result.destinationAnchor || null,
        notice: formatInboxRouteMoveNotice({
          count,
          destinationName: result.destinationName,
          blocked: result.plan && result.plan.blockedOnDestinationCount,
          recovered: result.plan && result.plan.recoveredOnMoveCount,
          refParents: result.plan && result.plan.refParents,
          refWarnings: result.plan && result.plan.refWarnings,
        }),
        handledRefs,
        reason: null,
      });
    } catch (error) {
      return fail("Inbox route failed; nothing was moved", "", "");
    }
  }

}
