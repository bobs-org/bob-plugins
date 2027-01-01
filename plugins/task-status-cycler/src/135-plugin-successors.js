// Successor-link wiring (plan:202610/successor_links.md `cycler_wiring`).
// Pool, identity, and apply helpers for the recover-and-link pass. The
// gated entry point `planAndApplySuccessorsNow` lives on 137 so this
// fragment stays under the 1000-line cap. Writes go through open editors
// or preimage-checked `vault.process`. Linking is best-effort: a close is
// never rolled back for a linking failure.

class TaskStatusCyclerSuccessorsMixin {
  // Nav `api.notice` v1 for the Unblocked card (plan 202610/successor_links.md
  // §12.6): the frozen `{ version, showUnblocked }` pair, or null when nav is
  // missing, old, or malformed. Never throws. Follows `getReviewWalkApi`.
  getNavNoticeApi() {
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const holder = plugins && plugins["bob-navigation-hotkeys"];
      const api = holder && holder.api;
      if (!api) {
        return null;
      }
      const notice = api.notice;
      if (!notice || !(Number(notice.version) >= 1)) {
        return null;
      }
      if (typeof notice.showUnblocked !== "function") {
        return null;
      }
      return notice;
    } catch (error) {
      return null;
    }
  }

  // Defensive read of the Obsidian Tasks plugin cache, ported from nav's
  // `readStageTasksCache` (`590-plugin-dependency-stage.js`) but normalized
  // with the cycler's own `normalizeTasksCacheTask`. Returns
  // `{ ready, tasks }`; anything unusable reads not-ready so callers fall
  // back to the vault scan. Never throws.
  readSuccessorTasksCache() {
    try {
      const plugins =
        (this.app && this.app.plugins && this.app.plugins.plugins) || {};
      const tasksPlugin = plugins["obsidian-tasks-plugin"];
      if (!tasksPlugin) {
        return { ready: false, tasks: [] };
      }
      const apis = [tasksPlugin.apiV1, tasksPlugin.api, tasksPlugin].filter(
        Boolean,
      );
      for (const api of apis) {
        if (!api || typeof api.getTasks !== "function") {
          continue;
        }
        const state =
          typeof api.getState === "function" ? api.getState() : "Warm";
        if (state !== "Warm") {
          return { ready: false, tasks: [] };
        }
        const raw = api.getTasks();
        if (!Array.isArray(raw)) {
          continue;
        }
        const tasks = raw
          .map((entry) => normalizeTasksCacheTask(entry))
          .filter((task) => task && !isExcludedSuccessorVaultPath(task.path));
        return { ready: true, tasks };
      }
    } catch (_error) {
      // Fall through to the vault scan.
    }
    return { ready: false, tasks: [] };
  }

  // Read one note's text for the successor pass: the open editor buffer
  // first, else `cachedRead`/`read`. Results are memoized in `cache`
  // (a Map) so the gate, pool, and mint lookups share one read per note.
  // Resolves to the text or null. Never throws.
  async readSuccessorNoteText(path, context, cache) {
    try {
      if (!path) {
        return null;
      }
      if (cache && cache.has(path)) {
        return cache.get(path);
      }
      const editors = this.getOpenMarkdownEditors(context || {});
      const editor = editors.get(path);
      if (editor && typeof editor.getValue === "function") {
        const text = editor.getValue();
        if (cache) {
          cache.set(path, typeof text === "string" ? text : null);
        }
        return typeof text === "string" ? text : null;
      }
      const vault = this.app && this.app.vault;
      const file = vault && typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(path)
        : null;
      const target = file ||
        (vault && typeof vault.getMarkdownFiles === "function"
          ? vault.getMarkdownFiles().find((candidate) =>
            candidate && candidate.path === path
          ) || null
          : null);
      if (!target) {
        if (cache) {
          cache.set(path, null);
        }
        return null;
      }
      const text = typeof vault.cachedRead === "function"
        ? await vault.cachedRead(target)
        : typeof vault.read === "function"
          ? await vault.read(target)
          : null;
      if (cache) {
        cache.set(path, typeof text === "string" ? text : null);
      }
      return typeof text === "string" ? text : null;
    } catch (error) {
      return null;
    }
  }

  // Add the other note of each idea note pair to `noteTexts`, a Map or an
  // object, so a project and its parked tasks are always planned together.
  // Reads nothing when no held note belongs to a pair. Never throws.
  async loadSuccessorIdeaNotes(noteTexts, context, cache) {
    try {
      const held = noteTexts instanceof Map ? noteTexts : new Map(Object.entries(noteTexts));
      await loadIdeaNotePartners(
        held,
        () => this.app.vault.getMarkdownFiles().map((file) => file.path),
        (path) => isExcludedSuccessorVaultPath(path)
          ? null
          : this.readSuccessorNoteText(path, context || {}, cache),
      );
      if (held !== noteTexts) {
        Object.assign(noteTexts, Object.fromEntries(held));
      }
    } catch (_error) {
      // Best effort: each note is then planned alone.
    }
    return noteTexts;
  }

  // The same for the recovery pass's documents: a blocked project and its
  // parked tasks are in two notes, so it needs both.
  async loadIdeaNoteDocuments(documents, { context, fileByPath, openEditors }) {
    const held = new Map(documents.map(({ path, text }) => [path, text]));
    const known = new Set(held.keys());
    await this.loadSuccessorIdeaNotes(held, context, null);
    for (const [path, text] of held) {
      if (!known.has(path)) {
        documents.push({
          path,
          text,
          file: fileByPath.get(path) || null,
          editor: openEditors.get(path) || null,
        });
      }
    }
  }

  // Gate + enrichment for the successor pass. Identities that already carry
  // a `taskId` pass through; identities with only a `blockId` get one look
  // at their own note's closed line (editor buffer first) via the same
  // `closedTaskIdentity` rule the toggles use. Returns `{ identities }` with
  // `text` filled when the line was found, or `{ identities, gated: true }`
  // when no `[id::]` survived: callers skip the rest with no vault-wide
  // read. Never throws.
  async resolveSuccessorClosedIdentities(closed, context, cache) {
    const identities = [];
    try {
      for (const identity of Array.isArray(closed) ? closed : []) {
        if (!identity || !identity.path) {
          continue;
        }
        const next = {
          path: String(identity.path),
          ...(identity.blockId ? { blockId: String(identity.blockId) } : {}),
          ...(identity.taskId ? { taskId: String(identity.taskId) } : {}),
          ...(identity.rootKey ? { rootKey: identity.rootKey } : {}),
          ...(identity.text ? { text: String(identity.text) } : {}),
        };
        // Identities without a `taskId` need the closed line to pass the
        // gate; identities with one still want its display text for the
        // notice predecessors. Either way the closed note is read at most
        // once (editor buffer first).
        if ((!next.taskId || !next.text) && next.blockId) {
          const noteText = await this.readSuccessorNoteText(
            next.path,
            context || {},
            cache,
          );
          if (typeof noteText === "string") {
            const lines = noteText.split(/\r?\n/);
            const lineText = lines.find((line) =>
              getTrailingBlockId(line) === next.blockId
            ) || null;
            if (lineText != null) {
              const resolved = closedTaskIdentity(next.path, lineText);
              if (resolved && resolved.taskId) {
                next.taskId = resolved.taskId;
              }
              if (!next.text) {
                try {
                  next.text = cleanDescription(
                    successorBodyAfterStatusBox(lineText),
                    "#task",
                    next.blockId || null,
                  );
                } catch (error) {
                  next.text = "";
                }
              }
            }
          }
        }
        identities.push(next);
      }
    } catch (error) {
      return { identities: [], gated: true };
    }
    const gated = !identities.some((identity) => identity.taskId);
    return gated ? { identities, gated: true } : { identities };
  }

  // Build the successor task pool. When Tasks reports Warm, the reverse
  // index comes from `getTasks()` with open editor buffers overriding their
  // notes; otherwise callers pass the cold full-scan documents. Returns
  // `{ tasks, noteTexts }` where `noteTexts` maps the candidate-note paths
  // (plus every open buffer) to text for block-ID minting. Never throws.
  async buildSuccessorPool(closedTaskIds, context, cache) {
    const noteTexts = new Map();
    try {
      const editors = this.getOpenMarkdownEditors(context || {});
      for (const [path, editor] of editors) {
        try {
          const text = editor.getValue();
          if (typeof text === "string") {
            noteTexts.set(path, text);
          }
        } catch (error) {
          // Best effort: the vault read below still covers the note.
        }
      }
      // Tasks is useful as a hint for likely note order, but a warm metadata
      // cache cannot prove that a dependency fan-out is complete. The reader
      // verifies unknown and invalidated content, including targets absent
      // from stale metadata, then supplies the complete task pool.
      const tasksCache = this.readSuccessorTasksCache();
      const inventory = await this.getDependencyCandidateInventory({
        context: context || {},
        explicitSources: noteTexts,
      });
      const candidateReader = this.getDependencyCandidateReader();
      if (
        inventory &&
        inventory.complete &&
        !inventory.superseded &&
        candidateReader &&
        candidateReader.generation === inventory.generation
      ) {
        const tasks = this.dependencyCandidateTasks(inventory);
        const contentCandidates = new Set(
          tasks
            .filter(
              (task) =>
                task &&
                Array.isArray(task.dependsOn) &&
                task.dependsOn.some((id) => closedTaskIds.has(String(id))),
            )
            .map((task) => task.path),
        );
        const candidatePaths = new Set();
        // Reuse the warm Tasks ordering where it agrees with verified
        // content, then append content-only candidates hidden by metadata.
        if (tasksCache.ready) {
          for (const task of tasksCache.tasks) {
            if (task && task.path && contentCandidates.has(task.path)) {
              candidatePaths.add(task.path);
            }
          }
        }
        for (const task of tasks) {
          if (
            task &&
            task.path &&
            Array.isArray(task.dependsOn) &&
            task.dependsOn.some((id) => closedTaskIds.has(String(id)))
          ) {
            candidatePaths.add(task.path);
          }
        }
        for (const path of candidatePaths) {
          if (!noteTexts.has(path)) {
            const text = await this.readSuccessorNoteText(
              path,
              context || {},
              cache,
            );
            if (typeof text === "string") {
              noteTexts.set(path, text);
            }
          }
        }
        return { tasks, noteTexts, warm: true };
      }
    } catch (error) {
      // Fall through to the cold scan.
    }
    return { tasks: null, noteTexts, warm: false };
  }

  // Cold fallback: read every Markdown note (editor buffers first), exactly
  // like `recoverBlockedDependentsNow`, so a cold Tasks cache still
  // recovers. Returns `{ documents }`. Never throws.
  async readSuccessorColdDocuments(context, cache) {
    const documents = [];
    let complete = true;
    try {
      const vault = this.app && this.app.vault;
      if (!vault || typeof vault.getMarkdownFiles !== "function") {
        return { documents, complete: false };
      }
      const openEditors = this.getOpenMarkdownEditors(context || {});
      const files = vault.getMarkdownFiles().filter(
        (file) =>
          file &&
          file.path &&
          MARKDOWN_EXTENSION_RE.test(file.path) &&
          !isExcludedSuccessorVaultPath(file.path),
      );
      for (const file of files) {
        try {
          const editor = openEditors.get(file.path);
          const text = editor
            ? editor.getValue()
            : typeof vault.cachedRead === "function"
              ? await vault.cachedRead(file)
              : typeof vault.read === "function"
                ? await vault.read(file)
                : null;
          if (typeof text !== "string") {
            complete = false;
            continue;
          }
          documents.push({ path: file.path, text });
          if (cache && !cache.has(file.path)) {
            cache.set(file.path, text);
          }
        } catch (error) {
          // Best effort: one unreadable note must not block the pass.
          complete = false;
        }
      }
    } catch (error) {
      // Best effort.
      complete = false;
    }
    return { documents, complete };
  }

  // Re-locate a Pomodoro-line close's entry by pre-edit headline (Work Log
  // writes can shift it). The closed `[x]` entry always survives the close,
  // so the restamped headline below is the relocation target; a missing row
  // returns null so callers report `failed` rather than guess. Never throws.
  relocateSuccessorClosingEntry(currentLines, hint) {
    try {
      const lines = Array.isArray(currentLines) ? currentLines : [];
      const lineText = hint && typeof hint.lineText === "string"
        ? hint.lineText
        : null;
      if (lineText == null) {
        return null;
      }
      let expected = null;
      try {
        expected = replaceTaskStatusSymbol(lineText, "x");
      } catch (error) {
        expected = null;
      }
      if (expected != null) {
        for (let line = 0; line < lines.length; line += 1) {
          if (String(lines[line] || "") === expected) {
            return line;
          }
        }
      }
      const name = hint && typeof hint.name === "string" ? hint.name : "";
      let best = null;
      for (let line = 0; line < lines.length; line += 1) {
        const text = String(lines[line] || "");
        let parts = null;
        try {
          parts = parsePomodoroEntryLineParts(text);
        } catch (error) {
          parts = null;
        }
        if (!parts) {
          continue;
        }
        let status = null;
        try {
          status = getTaskStatusForLine(text, line);
        } catch (error) {
          status = null;
        }
        if (!status || status.symbol !== "x") {
          continue;
        }
        if (String(parts.name || "") !== name) {
          continue;
        }
        if (best == null) {
          best = line;
        }
      }
      return best;
    } catch (error) {
      return null;
    }
  }

  // Apply successor note edits through the open editor (line re-check) or
  // `vault.process` (preimage check); mismatches mark rows `failed`. Never throws.
  async applySuccessorNoteEdits(plan, context) {
    let failed = 0;
    let failureReason = null;
    const failRow = (rowIndex, reason) => {
      failed += 1;
      if (!failureReason) {
        failureReason = reason;
      }
      const row = successorPlanRows(plan)[rowIndex];
      if (row && typeof row === "object") {
        row.link = null;
        row.not_linked = "failed";
      }
    };
    try {
      const edits = Array.isArray(plan.edits) ? plan.edits : [];
      const editsByPath = new Map();
      edits.forEach((edit, editIndex) => {
        if (!edit || !edit.path || !Number.isInteger(edit.line)) {
          return;
        }
        if (!editsByPath.has(edit.path)) {
          editsByPath.set(edit.path, []);
        }
        editsByPath.get(edit.path).push({ edit, editIndex });
      });
      const vault = this.app && this.app.vault;
      const openEditors = this.getOpenMarkdownEditors(context || {});
      const planRows = successorPlanRows(plan);
      const rowForEdit = (edit) => {
        for (let index = 0; index < planRows.length; index += 1) {
          const row = planRows[index];
          if (
            row &&
            row.note_path === edit.path &&
            Number(row.line) === Number(edit.line) &&
            row.not_linked !== "failed"
          ) {
            return index;
          }
        }
        return -1;
      };
      for (const [path, pathEdits] of editsByPath) {
        const editor = openEditors.get(path);
        if (editor && typeof editor.getLine === "function") {
          for (const { edit } of pathEdits) {
            let current = null;
            try {
              current = editor.getLine(edit.line);
            } catch (error) {
              current = null;
            }
            if (current !== edit.before) {
              failRow(rowForEdit(edit), "note changed before write");
              continue;
            }
            try {
              if (typeof editor.replaceRange !== "function") {
                failRow(rowForEdit(edit), "note cannot be updated safely");
                continue;
              }
              editor.replaceRange(
                edit.after,
                { line: edit.line, ch: 0 },
                { line: edit.line, ch: current.length },
              );
            } catch (error) {
              failRow(rowForEdit(edit), error.message || String(error));
            }
          }
          continue;
        }
        const file = vault && typeof vault.getAbstractFileByPath === "function"
          ? vault.getAbstractFileByPath(path)
          : null;
        const target = file ||
          (vault && typeof vault.getMarkdownFiles === "function"
            ? vault.getMarkdownFiles().find((candidate) =>
              candidate && candidate.path === path
            ) || null
            : null);
        if (!target) {
          for (const { edit } of pathEdits) {
            failRow(rowForEdit(edit), "note disappeared before write");
          }
          continue;
        }
        const canProcess = vault && typeof vault.process === "function";
        const canReadModify = vault &&
          typeof vault.read === "function" &&
          typeof vault.modify === "function";
        if (!canProcess && !canReadModify) {
          for (const { edit } of pathEdits) {
            failRow(rowForEdit(edit), "note cannot be updated safely");
          }
          continue;
        }
        const stale = [];
        const transform = (liveText) => {
          const text = String(liveText || "");
          const ending = text.includes("\r\n") ? "\r\n" : "\n";
          const lines = text.split(/\r?\n/);
          for (const { edit } of pathEdits) {
            if (String(lines[edit.line] || "") !== edit.before) {
              stale.push(edit);
              continue;
            }
            lines[edit.line] = edit.after;
          }
          return lines.join(ending);
        };
        try {
          if (canProcess) {
            await vault.process(target, transform);
          } else {
            const live = await vault.read(target);
            const next = transform(live);
            if (next !== live) {
              await vault.modify(target, next);
            }
          }
        } catch (error) {
          for (const { edit } of pathEdits) {
            failRow(rowForEdit(edit), error.message || String(error));
          }
          continue;
        }
        for (const edit of stale) {
          failRow(rowForEdit(edit), "note changed before write");
        }
      }
    } catch (error) {
      // Best effort: rows keep their planned values and the model reports
      // what landed via the failure count below.
    }
    return { failed, failureReason };
  }

  // Apply daily insertions as one editor transaction or through
  // `vault.process`; skipped placements mark their rows `failed`. Never throws.
  async applySuccessorDailyInsertions(plan, insertion, context, dailyPath) {
    let failed = 0;
    let failureReason = null;
    const failPlacement = (placement, reason) => {
      failed += 1;
      if (!failureReason) {
        failureReason = reason;
      }
      const row = successorPlanRows(plan)[placement && placement.rowIndex];
      if (row && typeof row === "object") {
        row.link = null;
        row.not_linked = "failed";
      }
    };
    try {
      const placements = Array.isArray(plan.placements) ? plan.placements : [];
      if (placements.length === 0) {
        return { failed, failureReason };
      }
      if (!insertion || !Array.isArray(insertion.splices)) {
        for (const placement of placements) {
          failPlacement(placement, "daily note changed");
        }
        return { failed, failureReason };
      }
      const skipped = new Set(
        (insertion.skipped || []).map((entry) => entry && entry.order),
      );
      const editors = this.getOpenMarkdownEditors(context || {});
      const editor = dailyPath ? editors.get(dailyPath) : null;
      if (editor && typeof editor.getValue === "function") {
        // Snapshot guard mirroring vault.process: a daily note edited while
        // the picker was open fails loudly instead of splicing stale.
        try {
          const live = editor.getValue();
          if (typeof insertion.snapshot === "string" && String(live || "") !== insertion.snapshot) {
            for (const placement of placements) {
              failPlacement(placement, "daily note changed before write");
            }
            return { failed, failureReason };
          }
        } catch (error) {
          for (const placement of placements) {
            failPlacement(placement, error.message || String(error));
          }
          return { failed, failureReason };
        }
        const cursor = typeof editor.getCursor === "function"
          ? editor.getCursor()
          : null;
        try {
          const lineCount = typeof editor.lineCount === "function"
            ? editor.lineCount()
            : typeof editor.lastLine === "function"
              ? editor.lastLine() + 1
              : null;
          const splices = insertion.splices.slice().sort(
            (left, right) => right.at - left.at,
          );
          for (const splice of splices) {
            const from = { line: splice.at, ch: 0 };
            const to = splice.deleteCount > 0
              ? { line: splice.at + splice.deleteCount, ch: 0 }
              : from;
            // An append at end-of-file has no newline to anchor to: lead
            // with one instead of trailing one, or the new lines would
            // join onto the last line.
            const atEof = lineCount != null && splice.deleteCount <= 0 &&
              splice.at >= lineCount;
            const replacement = splice.lines.length > 0
              ? atEof
                ? `\n${splice.lines.join("\n")}`
                : `${splice.lines.join("\n")}\n`
              : "";
            editor.replaceRange(replacement, from, to);
          }
        } catch (error) {
          for (const placement of placements) {
            failPlacement(placement, error.message || String(error));
          }
          return { failed, failureReason };
        }
        if (cursor && typeof editor.setCursor === "function") {
          try {
            const lineText = typeof editor.getLine === "function"
              ? editor.getLine(cursor.line) || ""
              : "";
            editor.setCursor({
              line: cursor.line,
              ch: Math.min(cursor.ch, lineText.length),
            });
          } catch (error) {
            // Best effort: the insertions already landed.
          }
        }
      } else {
        const vault = this.app && this.app.vault;
        const file = vault &&
            typeof vault.getAbstractFileByPath === "function"
          ? vault.getAbstractFileByPath(dailyPath)
          : null;
        const target = file ||
          (vault && typeof vault.getMarkdownFiles === "function"
            ? vault.getMarkdownFiles().find((candidate) =>
              candidate && candidate.path === dailyPath
            ) || null
            : null);
        if (!target || typeof vault.process !== "function") {
          for (const placement of placements) {
            failPlacement(placement, "daily note cannot be updated safely");
          }
          return { failed, failureReason };
        }
        const snapshot = insertion.snapshot;
        try {
          await vault.process(target, (liveText) => {
            if (String(liveText || "") !== snapshot) {
              throw new Error("daily note changed before write");
            }
            return insertion.text;
          });
        } catch (error) {
          for (const placement of placements) {
            failPlacement(placement, error.message || String(error));
          }
          return { failed, failureReason };
        }
      }
      const linkByRow = new Map();
      for (const link of insertion.links || []) {
        if (link && Number.isInteger(link.rowIndex)) {
          linkByRow.set(link.rowIndex, link);
        }
      }
      placements.forEach((placement, order) => {
        const row = successorPlanRows(plan)[placement && placement.rowIndex];
        if (!row || typeof row !== "object") {
          return;
        }
        if (skipped.has(order)) {
          failPlacement(placement, "daily note changed");
          return;
        }
        const link = linkByRow.get(placement.rowIndex);
        if (!link) {
          failPlacement(placement, "daily note changed");
          return;
        }
        row.link = {
          day_file: dailyPath,
          entry_name: link.entry_name || "",
          entry_line: link.entry_line,
          entry_created: link.entry_created === true,
          next_up: link.next_up === true,
          line: link.line,
          block_link: link.block_link,
          block_id_created: row.link ? row.link.block_id_created === true : false,
        };
      });
    } catch (error) {
      // Best effort: see `applySuccessorNoteEdits`.
    }
    return { failed, failureReason };
  }

  // Plain-text form of a successor model for the walk toast, the
  // `completeTaskAtCursor` additive result, and the no-nav fallback. Null
  // when there is nothing to say (no unblocked rows and no failure).
  successorNoticeForModel(model, options) {
    try {
      if (!model || typeof model !== "object") {
        return null;
      }
      const text = successorNoticeText(model, options);
      return text ? String(text) : null;
    } catch (error) {
      return null;
    }
  }

  // Present exactly one notice for a successor model. Walk and cursor-api
  // callers pass `{ successorNoticeTarget: "return" }` to compose the text
  // themselves and show nothing here; every other close shows the nav
  // Unblocked card, falling back to a plain Notice without nav. Resolves to
  // the shown/composed text, or null when silent. Never throws.
  presentSuccessorModel(model, context) {
    try {
      const active = context && typeof context === "object" ? context : {};
      const walkReturn = active.successorNoticeTarget === "return";
      const text = this.successorNoticeForModel(model, { composed: walkReturn });
      if (!text) {
        return null;
      }
      const offerCloseReceipt = successorOfferCloseHasReceipt(model);
      if (Array.isArray(model && model.resolved) && active.successorNoticeBox &&
          typeof active.successorNoticeBox === "object") {
        active.successorNoticeBox.excludeRefs = model.resolved.slice();
      }
      if (walkReturn && !offerCloseReceipt) {
        return text;
      }
      const relationBearing = !!(model && typeof model === "object" && (
        Array.isArray(model.relation_successors) ||
        Array.isArray(model.relation_held) ||
        model.relation_check === "unavailable"
      ));
      let noticeModel = model;
      if (relationBearing) {
        noticeModel = { ...model };
        if (model.relation_picker_opened === true) delete noticeModel.relation_held;
        delete noticeModel.relation_picker_opened;
      }
      // `successorJumpTarget: "return"` only defers landing. Suppress the ↗
      // line when a follow toast or composing owner will emit it; otherwise
      // this card is the one receipt.
      const followOwnsJump = active.successorNoticeTarget === "return" ||
        active.successorJumpReceipt === "follow";
      const jumpForNotice = followOwnsJump ? "" : (model && model.jump &&
        String(model.jump.label || model.jump.description || "").trim());
      if (jumpForNotice) {
        noticeModel = { ...noticeModel, jump: { label: jumpForNotice } };
      } else if (noticeModel && noticeModel.jump) {
        noticeModel = { ...noticeModel };
        delete noticeModel.jump;
      }
      const api = this.getNavNoticeApi();
      const hasKeepMoving = Array.isArray(model.keep_moving) && model.keep_moving.length > 0;
      const relationNoticeCompatible = !relationBearing || Number(api && api.version) >= 3;
      const closeNoticeCompatible = !offerCloseReceipt || Number(api && api.version) >= 4;
      const reqCloseNoticeCompatible =
        (!(Array.isArray(model && model.req_outcomes) && model.req_outcomes.length > 0) &&
          !(Array.isArray(model && model.req_met) && model.req_met.length > 0)) ||
        Number(api && api.version) >= 6;
      const agentStartsCompatible = !model.agent_starts || Number(api && api.version) >= 7;
      if (api && relationNoticeCompatible && closeNoticeCompatible &&
          reqCloseNoticeCompatible && agentStartsCompatible &&
          (!hasKeepMoving || Number(api.version) >= 2)) {
        try {
          const shown = api.showUnblocked(noticeModel);
          if (shown !== false) {
            return walkReturn ? "" : text;
          }
        } catch (error) {
          // Fall through to the plain Notice.
        }
      }
      try {
        new Notice(text);
      } catch (error) {
        // Best effort: the close already landed.
      }
      return walkReturn ? "" : text;
    } catch (error) {
      return null;
    }
  }

  async landSuccessorJump(model, context) {
    const jump = model && model.jump && typeof model.jump === "object"
      ? model.jump
      : null;
    if (!jump) return null;
    const active = context && typeof context === "object" ? context : {};
    if (active.successorJumpTarget === "return") {
      if (active.successorJumpBox && typeof active.successorJumpBox === "object") {
        active.successorJumpBox.jump = jump;
      }
      return jump;
    }
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const nav = plugins && plugins["bob-navigation-hotkeys"];
      const api = nav && nav.api;
      if (api && typeof api.landOnTask === "function") {
        await api.landOnTask(jump);
      }
    } catch (_error) {
      // The close and its notice already landed; navigation is best-effort.
    }
    return jump;
  }
}
