class BlockIdPromptTargetPlansAndRewritesMixin {
  sourceMarkerStillPresent(source, options = {}) {
    const lineText = source.editor.getLine(source.line) || "";
    const currentText = lineText.slice(source.startCh, source.endCh);

    if (currentText !== source.raw) {
      if (!options.quiet) {
        new Notice("Block marker link changed before it could be rewritten");
      }
      return false;
    }

    return true;
  }

  taskLineStillPresent(content, task, filePath) {
    const currentLine = contentLineAt(content, task && task.line);
    if (currentLine === null || currentLine !== task.rawLine) {
      new Notice(`Task link blocked: selected task changed in ${filePath}`);
      return false;
    }

    return true;
  }

  flushTaskSettlePending() {
    return flushTaskSettlePending(this.app);
  }

  // Apply a planTargetTaskUpdate() plan as one guarded target-note write: for
  // the active source note, every discrete edit is applied to the live editor
  // (so unrelated document state is left untouched); for any other note, an
  // open target editor wins over stale disk (preimage-checked), otherwise the
  // complete postimage is written in a single vault.modify call. Re-reads and
  // matches `expectedContent` first so a target that changed since the plan
  // was built is never silently overwritten. Disagreeing live buffers refuse
  // instead of guessing. When taskSettle v1 is present, the post-gesture
  // contents are settled in that same editor transaction or vault write;
  // missing, old, or throwing providers keep the pre-settle gesture write.
  // `options.onSettled` sees only a settle in `source.editor`: a background
  // pane does not hold the cursor, so it must never record a jump.
  async applyTargetTaskPlan(file, source, plan, expectedContent, options = {}) {
    const noticePrefix = options.noticePrefix || "Task link stopped";
    const quiet = options.quiet === true;
    let content = null;
    let targetEditor = null;
    if (file.path === source.sourcePath) {
      content = await this.readFileSnapshot(file, source);
    } else if (typeof readAuthoritativePromptTargetContent === "function") {
      const snapshot = await readAuthoritativePromptTargetContent(this, source, file);
      if (snapshot.ambiguous) {
        if (!quiet) {
          new Notice(`${noticePrefix}: ${file.path} changed before update`);
        }
        return false;
      }
      content = snapshot.content;
      targetEditor = snapshot.editor || null;
    } else {
      content = await this.readFileSnapshot(file, source);
    }
    if (content === null) {
      if (!quiet) {
        new Notice(`${noticePrefix}: ${file.path} could not be read`);
      }
      return false;
    }

    if (content !== expectedContent) {
      if (!quiet) {
        new Notice(`${noticePrefix}: ${file.path} changed before update`);
      }
      return false;
    }

    const identity = planTaskIdentityFromPlan(plan);
    const today = taskSettleTodayText(this.now());

    if (file.path === source.sourcePath) {
      if (applySettledGestureToEditor(this, source.editor, file.path, content, plan.content, identity, options.onSettled)) {
        return true;
      }
      if (!applyTaskPlanToEditor(this, source.editor, content, plan)) {
        if (!quiet) {
          new Notice(`${noticePrefix}: active note could not be modified`);
        }
        return false;
      }
      return true;
    }

    if (targetEditor && typeof targetEditor.replaceRange === "function") {
      if (applySettledGestureToEditor(this, targetEditor, file.path, content, plan.content, identity)) {
        return true;
      }
      if (!applyTaskPlanToEditor(this, targetEditor, content, plan)) {
        if (!quiet) {
          new Notice(`${noticePrefix}: ${file.path} changed before update`);
        }
        return false;
      }
      return true;
    }

    try {
      const settled = settleClosedNoteContents(this.app, file.path, plan.content, today);
      await this.app.vault.modify(file, settled);
      return true;
    } catch (error) {
      console.error("Block ID Prompt failed to modify task note", error);
      if (!quiet) {
        new Notice(`${noticePrefix}: ${file.path} could not be modified`);
      }
      return false;
    }
  }

  // When a Schedule Log entry was inserted into the same note the Pomodoro
  // source link lives in, everything from that insertion point onward shifts
  // down by one line. Return a copy of `source` with its line corrected so
  // sourceMarkerStillPresent/completeTaskSourceLink keep locating the marker
  // by position rather than by fuzzy text search.
  adjustSourceForPlan(source, targetPath, plan) {
    if (
      !plan ||
      !plan.logEntryAdded ||
      targetPath !== source.sourcePath ||
      plan.logInsertLine > source.line
    ) {
      return source;
    }

    return { ...source, line: source.line + 1 };
  }

  directRenameSourceStillPresent(source) {
    const lineText = source.editor.getLine(source.line) || "";
    const currentText = lineText.slice(source.startCh, source.endCh);

    if (currentText !== source.raw) {
      new Notice("Block ID rename blocked: selected block changed before rename");
      return false;
    }

    return true;
  }

  directAddSourceStillPresent(source) {
    if (!source.editor || typeof source.editor.getValue !== "function") {
      new Notice("Block ID add blocked: active note could not be read");
      return false;
    }

    const lines = source.editor.getValue().split("\n");
    if (
      source.rangeStartLine < 0 ||
      source.rangeEndLine >= lines.length ||
      source.line >= lines.length
    ) {
      new Notice("Block ID add blocked: selected block changed before add");
      return false;
    }

    const currentBlockText = lineRangeText(
      lines,
      source.rangeStartLine,
      source.rangeEndLine,
    );
    if (currentBlockText !== source.expectedBlockText) {
      new Notice("Block ID add blocked: selected block changed before add");
      return false;
    }

    return true;
  }

  // Plans a whole rename against one set of snapshots: every referencing
  // note's link rewrites plus, when the ID actually changes, the destination's
  // `^id` edit (kind "block-id") in the destination note's own edit list, so
  // each note is written exactly once (see 155-block-rename-writes.js).
  // `editCount` counts link edits only.
  async buildReferenceRewritePlan(source, destination, newId, options = {}) {
    const requireSourceMarker = options.requireSourceMarker !== false;
    const renamesId = newId !== source.oldId;
    const candidateFiles = await this.collectCandidateReferenceFiles(
      destination.file,
      source,
    );
    const filePlans = [];
    let editCount = 0;
    let unsupportedCount = 0;
    let sourceMarkerPlanned = false;
    let rename = null;

    for (const file of candidateFiles) {
      const read = await this.readRenameSnapshot(file, source);
      if (read.ambiguous) {
        new Notice(`Block ID rename blocked: ${file.path} changed before rewrite`);
        return null;
      }
      const snapshot = read.content;
      if (snapshot === null) {
        new Notice(`Block ID rename blocked: ${file.path} could not be read`);
        return null;
      }

      const sourceMarkerStart =
        requireSourceMarker && file.path === source.sourcePath
          ? editorPositionToIndex(snapshot, {
              line: source.line,
              ch: source.startCh,
            })
          : null;
      const sourceMarkerEnd =
        sourceMarkerStart === null ? null : sourceMarkerStart + source.raw.length;
      const edits = [];

      for (const reference of collectWikiBlockReferences(snapshot)) {
        if (reference.oldId !== source.oldId) {
          continue;
        }

        const targetFile = this.resolveReferenceDestination(reference, file.path);
        if (!targetFile || targetFile.path !== destination.file.path) {
          continue;
        }

        if (snapshot.slice(reference.start, reference.end) !== reference.raw) {
          unsupportedCount += 1;
          continue;
        }

        const replacement = sourceReplacement(reference, newId);
        if (replacement !== reference.raw) {
          edits.push({
            start: reference.start,
            end: reference.end,
            replacement,
          });
          editCount += 1;
        }

        if (
          file.path === source.sourcePath &&
          reference.start === sourceMarkerStart &&
          reference.end === sourceMarkerEnd
        ) {
          sourceMarkerPlanned = true;
        }
      }

      for (const reference of collectMarkdownBlockReferences(snapshot)) {
        if (reference.oldId !== source.oldId) {
          continue;
        }

        const targetFile = this.resolveReferenceDestination(reference, file.path);
        if (targetFile && targetFile.path === destination.file.path) {
          unsupportedCount += 1;
        }
      }

      if (!validateNonOverlappingEdits(edits)) {
        new Notice("Block ID rename blocked: overlapping link edits were found");
        return null;
      }

      if (renamesId && file.path === destination.file.path) {
        if (promptBlockIdsInUse(snapshot, source.oldId).has(newId)) {
          new Notice(`Block ID '${newId}' already exists in ${file.path}`);
          return null;
        }

        const idMatches = blockTokenMatches(snapshot, source.oldId);
        if (idMatches.length !== 1) {
          new Notice(
            `Block ID rename stopped: old ID was not found exactly once in ${file.path}`,
          );
          return null;
        }

        const idMatch = idMatches[0];
        edits.push({
          start: idMatch.start,
          end: idMatch.end,
          replacement: `^${newId}`,
          kind: "block-id",
        });
        if (!validateNonOverlappingEdits(edits)) {
          new Notice("Block ID rename blocked: overlapping link edits were found");
          return null;
        }

        const lineStart = snapshot.lastIndexOf("\n", idMatch.start - 1) + 1;
        const lineEnd = snapshot.indexOf("\n", idMatch.start);
        rename = {
          destinationPath: file.path,
          oldId: source.oldId,
          newId,
          taskLine: snapshot.slice(lineStart, lineEnd === -1 ? snapshot.length : lineEnd),
        };
      }

      if (edits.length > 0) {
        filePlans.push({
          file,
          content: snapshot,
          edits,
        });
      }
    }

    if (requireSourceMarker && !sourceMarkerPlanned) {
      new Notice("Block ID rename blocked: source marker link was not found");
      return null;
    }

    if (renamesId && rename === null) {
      new Notice(
        `Block ID rename stopped: old ID was not found exactly once in ${destination.file.path}`,
      );
      return null;
    }

    return {
      filePlans,
      editCount,
      unsupportedCount,
      rename,
    };
  }

  replaceSourceLink(source, id, options = {}) {
    const lineText = source.editor.getLine(source.line) || "";
    const currentText = lineText.slice(source.startCh, source.endCh);

    if (currentText !== source.raw) {
      if (!options.quiet) {
        new Notice("Block marker link changed before it could be rewritten");
      }
      return false;
    }

    this.suppressEditorScans();
    source.editor.replaceRange(
      sourceReplacement(source, id),
      { line: source.line, ch: source.startCh },
      { line: source.line, ch: source.endCh },
    );

    return true;
  }

  async completeTaskSourceLink(source, id, destinationPath) {
    if (
      !source.editor ||
      typeof source.editor.getValue !== "function" ||
      typeof source.editor.replaceRange !== "function"
    ) {
      new Notice("Block marker link changed before it could be rewritten");
      return null;
    }

    const snapshot = source.editor.getValue();
    const markerStart = editorPositionToIndex(snapshot, {
      line: source.line,
      ch: source.startCh,
    });
    const markerEnd = markerStart === null ? null : markerStart + source.raw.length;
    if (
      markerStart === null ||
      markerEnd === null ||
      snapshot.slice(markerStart, markerEnd) !== source.raw
    ) {
      new Notice("Block marker link changed before it could be rewritten");
      return null;
    }

    const replacement = sourceReplacement(source, id, CANONICAL_BLOCK_LINK_PREFIX);
    const cleanup = planFuturePomodoroLinkCleanup(snapshot, {
      sourceLine: source.line,
      sourcePath: source.sourcePath,
      targetPath: destinationPath,
      targetBlockId: id,
      resolveTarget: (reference) =>
        this.resolveReferenceDestination(reference, source.sourcePath),
    });
    let edits = [
      { start: markerStart, end: markerEnd, replacement },
      ...cleanup.edits,
    ];
    const agreedPlan = await agreePomodoroLedgerPlan(
      this,
      source.sourcePath,
      snapshot,
      { edits },
      cleanup.touchedEntryOffsets,
    );
    edits = agreedPlan.edits || edits;

    if (
      !validateNonOverlappingEdits(edits) ||
      source.editor.getValue() !== snapshot
    ) {
      new Notice("Block marker link changed before it could be rewritten");
      return null;
    }

    this.suppressEditorScans();
    const sorted = [...edits].sort((left, right) => right.start - left.start);
    if (
      source.trigger === "((" &&
      dispatchTaskWikilinkCompletion(
        source.editor,
        sorted.map((edit) => ({ from: edit.start, to: edit.end, insert: edit.replacement })),
        markerStart + replacement.length,
      )
    ) {
      return { removedCount: cleanup.removedCount };
    }
    for (const edit of sorted) {
      source.editor.replaceRange(
        edit.replacement,
        indexToEditorPosition(snapshot, edit.start),
        indexToEditorPosition(snapshot, edit.end),
      );
    }

    setEditorCursorIfPossible(source.editor, {
      line: source.line,
      ch: source.startCh + replacement.length,
    });

    return { removedCount: cleanup.removedCount };
  }

  futureLinkCleanupNoticeSuffix(removedCount) {
    if (!Number.isInteger(removedCount) || removedCount <= 0) {
      return "";
    }

    return ` · removed ${removedCount} future ${pluralize(
      removedCount,
      "link",
      "links",
    )}`;
  }

  revertTaskPickerMarker(source, options = {}) {
    const lineText = source.editor.getLine(source.line) || "";
    const currentText = lineText.slice(source.startCh, source.endCh);

    if (currentText !== source.raw) {
      if (!options.quiet) {
        new Notice("Block marker link changed before it could be rewritten");
      }
      return false;
    }

    this.suppressEditorScans();
    source.editor.replaceRange(
      taskPickerRevertReplacement(source),
      { line: source.line, ch: source.startCh },
      { line: source.line, ch: source.endCh },
    );
    setEditorCursorIfPossible(source.editor, {
      line: source.line,
      ch: taskPickerRevertCursorCh(source),
    });

    return true;
  }

}
