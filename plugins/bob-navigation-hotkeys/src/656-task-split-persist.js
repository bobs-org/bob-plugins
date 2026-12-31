// Guarded task-split persistence and the `api.taskSplit` v2 namespace.
// Extracted from `653-plugin-task-split.js` so the ordinary split gesture
// and the requirement-carry API share one write path: the destination note
// first, then any other changed note, then the source stub, with preimage
// guards on every write, rollback of applied writes, and recovery copies
// when a created note cannot be safely removed. The API itself never
// navigates and never shows its own Undo notice; callers own those.
//
// Text that already carries `#agent` becomes a live request the moment it is
// a task. Every path here asks before that arms a task with TODOs, and the
// writer refuses a plan whose approval does not cover it.

const TASK_SPLIT_TODOS_CHANGED = "The task's TODOs changed; nothing was split";
const TASK_SPLIT_LINKS_UNREAD = "Could not read every note that may link here; nothing was split";

// Every new task of a plan that a live tag would arm. A requirement keeps its
// own word on the card; a mixed selection is a split.
function taskSplitTodoRequest(plan, before) {
  const tasks = (plan && Array.isArray(plan.tasks) && plan.tasks) || [];
  const carried = tasks.every((task) => task.req_depth !== undefined && task.req_depth !== null);
  return agentTodoMadeRequest(
    carried ? "carry" : "split", before, { ...before, ...plan.files }, tasks,
  );
}

class BobNavigationHotkeysTaskSplitPersistMixin {
  // `{ confirmed, approval }`. `before` holds the notes the plan was made
  // from; a card can stay open for a while, so they are read again after it.
  async confirmTaskSplitTodos(plan, before, options = {}) {
    const request = taskSplitTodoRequest(plan, before);
    if (!request) {
      return { confirmed: true, approval: null };
    }
    const { confirmed, asked, approval } = await agentTodoConfirm(this.app, request);
    if (confirmed && asked && !(await this.taskSplitNotesHold(before, options))) {
      new Notice("The note changed while the card was open; nothing was split");
      return { confirmed: false, approval: null };
    }
    return { confirmed, approval };
  }

  // Plan a split together with the notes that link to a row it carries into
  // another note, so one write repairs them all. `planWith(files, notePaths)`
  // plans: the first pass says which IDs leave the note. Returns the plan and
  // the preimages of every note it reads or changes. Throws when a note cannot
  // be read, before anything is written.
  async planTaskSplitWithLinks(files, planWith) {
    const planOf = (planned) => planned.plan || planned;
    const first = planWith(files, []);
    const { relocated_block_ids: ids = [], owner_path: ownerPath } = planOf(first);
    if (ids.length === 0) {
      return { planned: first, files };
    }
    const { paths, notes } = await this.readTaskSplitLinkingNotes(ownerPath, ids, files);
    const planned = planWith({ ...files, ...notes }, paths);
    const changed = planOf(planned).files || {};
    const linked = Object.entries(notes).filter(([path]) => Object.hasOwn(changed, path));
    return { planned, files: { ...files, ...Object.fromEntries(linked) } };
  }

  // Every note path of the vault, and the text of each note outside `files`
  // that names one of `ids`. An open note's editor is ahead of its file.
  async readTaskSplitLinkingNotes(ownerPath, ids, files) {
    const { vault } = this.app;
    const names = ids.flatMap((id) => [`#^${id}`, tryDependencyId(ownerPath, id)]).filter(Boolean);
    const paths = [];
    const notes = {};
    for (const file of typeof vault.getMarkdownFiles === "function" ? vault.getMarkdownFiles() : []) {
      paths.push(file.path);
      if (Object.hasOwn(files, file.path)) continue;
      const { content } = await this.getTaskMoveFileSnapshot(file);
      if (names.some((name) => content.includes(name))) notes[file.path] = content;
    }
    return { paths, notes };
  }

  async taskSplitNotesHold(before, { sourcePath, sourceEditor } = {}) {
    try {
      const { vault } = this.app;
      for (const [path, text] of Object.entries(before)) {
        const editor = path === sourcePath && sourceEditor
          ? sourceEditor
          : this.getOpenMarkdownEditorForPath(path);
        const live = editor && typeof editor.getValue === "function"
          ? editor.getValue()
          : await vault.cachedRead(vault.getAbstractFileByPath(path));
        if (String(live || "") !== text) {
          return false;
        }
      }
      return true;
    } catch (_error) {
      return false;
    }
  }

  // Runs on the text that is about to land, whether or not a card was shown.
  taskSplitTodosHold(plan, before, approval) {
    const request = taskSplitTodoRequest(plan, before);
    return !request || agentTodoVerify(this.app, approval, request);
  }

  // Persist every postimage of a task-split plan. `context` carries the
  // source path, its open editor (when any), and the plan-time `before`
  // contents keyed by path; `todoApproval` covers the plan's new `#agent`
  // tasks. Returns `{ok: true, written, restores}` or a
  // typed `{ok: false, code, message, failedPaths?}` refusal. `restores`
  // holds exact before/after snapshots plus `created` flags for every
  // changed file, so a later Undo can restore the whole batch.
  async persistTaskSplitPostimages(plan, context) {
    const vault = this.app && this.app.vault;
    if (!vault) {
      return {
        ok: false,
        code: "split_unavailable",
        message: "Vault content updates are unavailable",
      };
    }
    const input = context && typeof context === "object" ? context : {};
    const sourcePath = String(input.sourcePath || "");
    const settleToday = String(
      input.today || formatProjectTaskCreatedDate(new Date()),
    );
    const session = {
      sourcePath,
      editor: input.sourceEditor || null,
      settleNav: true,
      settleToday,
      dailyPath: input.dailyPath,
    };
    const before =
      input.before && typeof input.before === "object" ? input.before : {};
    const postimages = (plan && plan.files) || {};
    const ordered = Object.keys(postimages).sort((left, right) => {
      const rank = (entry) =>
        entry === plan.cursor.path && entry !== sourcePath
          ? 0
          : entry === sourcePath
            ? 2
            : 1;
      return rank(left) - rank(right) || (left < right ? -1 : left > right ? 1 : 0);
    });
    const stagedChanges = new Map();
    for (const entry of ordered) {
      const hasPreimage = Object.prototype.hasOwnProperty.call(before, entry);
      stagedChanges.set(entry, Object.freeze({
        before: hasPreimage ? String(before[entry]) : "",
        after: String(postimages[entry]),
      }));
    }
    const settledChanges = prepareNavSettledChangeMap(
      this,
      stagedChanges,
      { today: settleToday, dailyPath: input.dailyPath },
    );
    // Upfront: a changed path that already exists must be a Markdown note.
    // No write has happened yet, so this refusal leaves nothing behind.
    for (const entry of ordered) {
      const file =
        typeof vault.getAbstractFileByPath === "function"
          ? vault.getAbstractFileByPath(entry)
          : null;
      if (file && !this.isMarkdownFile(file)) {
        return {
          ok: false,
          code: "split_destination_not_markdown",
          message: `Split destination is not a Markdown note: ${entry}`,
        };
      }
      const hasPreimage = Object.prototype.hasOwnProperty.call(before, entry);
      if ((file && !hasPreimage) || (!file && hasPreimage)) {
        return {
          ok: false,
          code: "split_write_failed",
          message: "Split destination changed; nothing was written",
        };
      }
    }
    if (!this.taskSplitTodosHold(plan, before, input.todoApproval)) {
      return taskSplitError("split_todos_changed", TASK_SPLIT_TODOS_CHANGED);
    }
    const written = [];
    try {
      for (const entry of ordered) {
        const change = settledChanges.get(entry);
        const hadPreimage = Object.prototype.hasOwnProperty.call(
          before,
          entry,
        );
        const file =
          typeof vault.getAbstractFileByPath === "function"
            ? vault.getAbstractFileByPath(entry)
            : null;
        if (file && !this.isMarkdownFile(file)) {
          throw new Error(
            `Split destination is not a Markdown note: ${entry}`,
          );
        }
        if (file) {
          if (!hadPreimage) {
            throw new Error("Split destination changed; nothing was written");
          }
          written.push(
            await this.writeTaskMoveChange(
              entry,
              change,
              file,
              session,
            ),
          );
        } else {
          if (hadPreimage) {
            throw new Error("Split destination changed; nothing was written");
          }
          if (typeof vault.create !== "function") {
            throw new Error("Vault content updates are unavailable");
          }
          const created = await vault.create(entry, change.after);
          written.push({
            path: entry,
            file: created,
            editor: null,
            change: { before: "", after: change.after },
            created: true,
            settleOutcome: null,
          });
        }
      }

      const finalContents = new Map();
      const lineMaps = {};
      for (const entry of ordered) {
        const staged = settledChanges.get(entry);
        const record = written.find((item) => item.path === entry);
        finalContents.set(entry, record ? record.change.after : staged.after);
        lineMaps[entry] = record && record.settleOutcome &&
          record.settleOutcome.lineMap
          ? record.settleOutcome.lineMap
          : staged.lineMap;
      }
      const plannedTasks = Array.isArray(plan && plan.tasks) ? plan.tasks : [];
      const stagedAnchors = plannedTasks.map((task) => {
        const path = String(task && task.path || "");
        const line = Math.floor(Number(task && task.line));
        const stagedLines = splitMarkdownContent(String(postimages[path] || "")).lines;
        const text = line > 0 ? String(stagedLines[line - 1] || "") : "";
        const blockId = task && typeof task.block_id === "string"
          ? task.block_id
          : navTaskSettleLineBlockId(text);
        return { path, line, blockId, text };
      });
      if (stagedAnchors.length === 0 && plan && plan.cursor) {
        const path = String(plan.cursor.path || "");
        const line = Math.floor(Number(plan.cursor.line));
        const stagedLines = splitMarkdownContent(String(postimages[path] || "")).lines;
        const text = line > 0 ? String(stagedLines[line - 1] || "") : "";
        stagedAnchors.push({
          path,
          line,
          blockId: navTaskSettleLineBlockId(text),
          text,
        });
      }
      const anchors = stagedAnchors.map((anchor) =>
        navResolveSettledTaskAnchor(
          String(finalContents.get(anchor.path) || ""),
          anchor,
        ),
      );
      if (anchors.some((anchor) => !anchor)) {
        throw new Error("Split task anchor could not be resolved after settling");
      }
      const cursorPlanTask = plannedTasks.find((task) =>
        task && plan && plan.cursor &&
          task.path === plan.cursor.path && task.line === plan.cursor.line,
      );
      const cursorPlanIndex = cursorPlanTask
        ? plannedTasks.indexOf(cursorPlanTask)
        : -1;
      const cursorAnchor = anchors[cursorPlanIndex] || anchors[0] || null;
      const moveMap = input.moveMap && typeof input.moveMap === "object"
        ? {
            ...input.moveMap,
            moves: (Array.isArray(input.moveMap.moves) ? input.moveMap.moves : [])
              .map((move) => ({
                ...move,
                to: navMapSettledOneBasedLine(
                  lineMaps[String(input.moveMap.destinationPath || "")],
                  move.to,
                ),
              })),
          }
        : null;
      const tasks = plannedTasks.map((task, index) => ({
        ...task,
        path: anchors[index].path,
        line: anchors[index].line,
        block_id: anchors[index].blockId,
        text: anchors[index].text,
      }));
      const records = new Map(written.map((entry) => [entry.path, entry]));
      const restores = ordered.map((entry) => {
        const record = records.get(entry);
        return {
          path: entry,
          before: record
            ? String(record.change.before)
            : stagedChanges.get(entry).before,
          after: record
            ? String(record.change.after)
            : String(finalContents.get(entry) || ""),
          created: record ? record.created === true : false,
        };
      });
      return {
        ok: true,
        written,
        restores,
        anchor: cursorAnchor,
        anchors: Object.freeze(anchors),
        tasks: Object.freeze(tasks),
        moveMap,
        lineMaps: Object.freeze(lineMaps),
      };
    } catch (error) {
      const partial = error && error.taskMoveAppliedEntry;
      if (
        partial &&
        partial.path &&
        !written.some((entry) => entry.path === partial.path)
      ) {
        written.push(partial);
      }
      const failedPaths = await this.rollbackTaskMoveChanges(
        written.filter((entry) => !entry.created),
      );
      for (const entry of written.filter((entry) => entry.created)) {
        if (failedPaths.length > 0) {
          // Keep the destination copy if any source postimage could not be
          // restored. A duplicate is recoverable; deleting it could lose work.
          failedPaths.push(entry.path);
          continue;
        }
        try {
          const current = String(
            (await vault.cachedRead(entry.file)) || "",
          );
          if (current !== entry.change.after) {
            failedPaths.push(entry.path);
            continue;
          }
          await vault.delete(entry.file);
        } catch (ignoredError) {
          failedPaths.push(entry.path);
        }
      }
      if (failedPaths.length > 0) {
        const paths = [...new Set(failedPaths)];
        return {
          ok: false,
          code: "split_partial_write",
          message: `Split wrote partially — review: ${paths.join(", ")}`,
          failedPaths: paths,
        };
      }
      return {
        ok: false,
        code: "split_write_failed",
        message:
          (error && error.message) || "Split failed to apply",
      };
    }
  }

  // Ctrl+Shift+T on a requirement head: carry through `api.taskSplit`
  // with one notice, one landing, and exactly one Ctrl+O history record.
  // The API owns planning and guarded persistence; this command owns the
  // notice and the navigation.
  async splitRequirementCarry(editor, sourceFile, sourceContent, cursor) {
    const liveLines = taskSplitLines(String(sourceContent || ""));
    const expectedLine = taskSplitLineDigest(
      taskSplitStripEnding(liveLines[cursor.line] || ""),
    );
    let result;
    try {
      result = await this.taskSplitCarryReq({
        notePath: sourceFile.path,
        line: cursor.line + 1,
        expectedLine,
      });
    } catch (error) {
      new Notice("Split failed to apply");
      return false;
    }
    if (!result || result.ok !== true) {
      // A declined card is its own answer.
      if (!result || result.code !== "split_todos_kept") {
        new Notice((result && result.message) || "Split failed to apply");
      }
      return false;
    }
    const landingLine = Math.max(0, (result.task.line || 1) - 1);
    if (result.task.path !== sourceFile.path) {
      this.showGuardedUndoNotice(
        result.notice || "Split requirement into task",
        (result.restores || []).map((restore) => ({
          path: restore.path,
          file:
            (this.app &&
              this.app.vault &&
              typeof this.app.vault.getAbstractFileByPath === "function" &&
              this.app.vault.getAbstractFileByPath(restore.path)) ||
            null,
          before: restore.before,
          after: restore.after,
          created: restore.created === true,
        })),
        {
          actionLabel: "Undo split",
          successMessage: "Undid split",
          failureLabel: "Could not undo split",
        },
      );
    } else {
      try {
        if (editor && typeof editor.setCursor === "function") {
          editor.setCursor(landingLine, 0);
          holdTaskHeadlineIfTask(this, editor, landingLine);
        }
      } catch (_cursorError) {
        // Landing the cursor is a nicety; the write already landed.
      }
      new Notice(result.notice || "Split requirement into task");
    }
    try {
      if (typeof this.ensureVimJumpHistory === "function") {
        this.ensureVimJumpHistory();
      }
      recordVimJumpTransition(
        this.vimJumpHistory,
        {
          path: sourceFile.path,
          line: cursor.line,
          ch: cursor.ch || 0,
        },
        { path: result.task.path, line: landingLine, ch: 0 },
      );
    } catch (_jumpError) {
      // Navigation still succeeds if jump history is unavailable.
    }
    if (result.task.path === sourceFile.path) {
      return true;
    }
    let opened = false;
    try {
      const destinationFile = this.app.vault.getAbstractFileByPath(
        result.task.path,
      );
      if (
        destinationFile &&
        typeof this.openMarkdownFileWithLeafReuse === "function"
      ) {
        opened = await this.openMarkdownFileWithLeafReuse(
          destinationFile,
          null,
        );
      }
    } catch (_openError) {
      opened = false;
    }
    if (opened) {
      try {
        const destinationView = this.getActiveMarkdownView();
        const destinationEditor =
          destinationView &&
          destinationView.file &&
          destinationView.file.path === result.task.path
            ? destinationView.editor
            : null;
        if (
          destinationEditor &&
          typeof destinationEditor.setCursor === "function"
        ) {
          destinationEditor.setCursor(landingLine, 0);
          holdTaskHeadlineIfTask(this, destinationEditor, landingLine);
        }
      } catch (_cursorError) {
        // The task landed; placing the cursor is a nicety after opening.
      }
    } else {
      new Notice(`Split completed in ${result.task.path}`);
    }
    return true;
  }

  // `api.taskSplit.carryReq`: carry the requirement at the 1-based
  // `line` of `notePath` into its own task. `expectedLine` is the digest of
  // the req line the caller saw; `expectedOwnerPreimage` is the exact
  // owner-block text the caller saw. Both refuse as `split_stale_ref` when
  // the note moved underneath the caller. Missing targets and unavailable
  // writers are typed refusals, never writes. Returns `{ok: true, task,
  // moveMap, restores, notice, cursor}` or `{ok: false, code, message,
  // failedPaths?}`. `task` is `{path, line, blockId, text}` with 1-based
  // `line`; `moveMap` is `{sourcePath, destinationPath, moves}` with 1-based
  // line moves; `restores` carries exact before/after snapshots and
  // `created` flags for every changed file. The result never navigates and
  // never shows an Undo notice: the standalone command owns its
  // notice/navigation, and the close card owns the batch receipt.
  //
  // A carry that would arm a task with TODOs asks first, and a declined card
  // refuses as `split_todos_kept`. A caller that already asked for several
  // carries at once passes the matching `approval` from `confirmCarries`:
  // then no card opens, and a carry it does not cover refuses as
  // `split_todos_changed`.
  async taskSplitCarryReq(request) {
    const input = request && typeof request === "object" ? request : {};
    const planning = await this.planTaskSplitCarryReq(input);
    if (!planning.ok) {
      return planning;
    }
    const { planned, files, sourceEditor, today } = planning;
    const todoRequest = Object.hasOwn(input, "approval")
      ? null
      : taskSplitTodoRequest(planned.plan, files);
    if (todoRequest) {
      const todos = await agentTodoConfirm(this.app, todoRequest);
      if (!todos.confirmed) {
        return taskSplitError("split_todos_kept", "The requirement stays; its TODOs are still open");
      }
      // Plan again from the note as it is now. The line's digest refuses a
      // requirement that moved, and the writer refuses TODOs that changed.
      const line = taskSplitLines(files[String(input.notePath)])[Math.floor(Number(input.line)) - 1];
      return this.taskSplitCarryReq({
        ...input,
        expectedLine: input.expectedLine || taskSplitLineDigest(taskSplitStripEnding(line)),
        approval: todos.approval,
      });
    }
    const persisted = await this.persistTaskSplitPostimages(planned.plan, {
      sourcePath: String(input.notePath),
      sourceEditor,
      before: files,
      today,
      moveMap: planned.moveMap,
      todoApproval: input.approval,
    });
    if (!persisted.ok) {
      return persisted;
    }
    return {
      ok: true,
      task: persisted.anchor
        ? {
            ...planned.task,
            path: persisted.anchor.path,
            line: persisted.anchor.line,
            blockId: persisted.anchor.blockId,
          }
        : planned.task,
      moveMap: persisted.moveMap || planned.moveMap,
      restores: persisted.restores,
      notice: planned.plan.notice,
      cursor: persisted.anchor
        ? { path: persisted.anchor.path, line: persisted.anchor.line }
        : planned.plan.cursor,
    };
  }

  // `api.taskSplit.confirmCarries`: one question for every carry of a close
  // card, before the first of them is written. Each entry of `carries` gets
  // the notes as the carries before it leave them and returns the request it
  // will pass to `carryReq`, or null when its requirement is gone. Returns
  // `{ confirmed, asked, approvals }`: one approval per carry, bound to the
  // task that carry makes, so each write is checked against its own plan.
  async taskSplitConfirmCarries(request) {
    const input = request && typeof request === "object" ? request : {};
    const before = { ...(input.notes || {}) };
    let notes = { ...before };
    const steps = [];
    for (const describe of Array.isArray(input.carries) ? input.carries : []) {
      const carry = describe({ ...notes });
      const planning = carry ? await this.planTaskSplitCarryReq(carry, notes) : null;
      if (!planning || !planning.ok) {
        // Its own write reports why, and an unapproved carry arms nothing.
        steps.push(null);
        continue;
      }
      const { planned: { plan, task }, files, today } = planning;
      steps.push({ task, request: taskSplitTodoRequest(plan, files) });
      const settled = prepareNavSettledChangeMap(this, new Map(
        Object.entries(plan.files).map(([path, after]) => [path, { before: files[path] || "", after }]),
      ), { today });
      notes = { ...files };
      for (const [path, text] of Object.entries(files)) {
        if (!Object.hasOwn(before, path)) before[path] = text;
      }
      for (const [path, change] of settled) notes[path] = change.after;
    }
    const arming = steps.filter((step) => step && step.request);
    const all = agentTodoMadeRequest("carry", before, notes, arming.map(({ task }) => ({
      path: task.path,
      line: taskSplitLocateLine(notes[task.path], task.blockId) + 1,
    })));
    const read = agentTodoReaderForApp(this.app);
    const { confirmed, asked } = all
      ? await agentTodoConfirm(this.app, all, { read })
      : { confirmed: true, asked: false };
    return {
      confirmed,
      asked,
      approvals: confirmed
        ? steps.map((step) => (step && step.request
          ? agentTodoApprove(agentTodoReview(step.request, read).evidence)
          : null))
        : [],
    };
  }

  // Plans one carry without writing. `notes` holds texts that stand in for
  // the vault: what earlier carries of the same card will have left.
  async planTaskSplitCarryReq(input, notes = {}) {
    const notePath = String(input.notePath || "");
    const line = Math.floor(Number(input.line || 0));
    if (!notePath || !Number.isInteger(line) || line < 1) {
      return {
        ok: false,
        code: "split_stale_ref",
        message: "stale requirement reference; list candidates and try again",
      };
    }
    // Editor-first live text: the open editor is fresher than the vault.
    let sourceEditor = null;
    let source = Object.hasOwn(notes, notePath) ? notes[notePath] : null;
    if (source === null) {
      try {
        sourceEditor =
          typeof this.getOpenMarkdownEditorForPath === "function"
            ? this.getOpenMarkdownEditorForPath(notePath)
            : null;
        if (sourceEditor && typeof sourceEditor.getValue === "function") {
          source = String(sourceEditor.getValue() || "");
        }
      } catch (_error) {
        sourceEditor = null;
      }
    }
    const vault = this.app && this.app.vault;
    if (source === null) {
      try {
        const sourceFile =
          vault && typeof vault.getAbstractFileByPath === "function"
            ? vault.getAbstractFileByPath(notePath)
            : null;
        if (!sourceFile) {
          return {
            ok: false,
            code: "split_owner_missing",
            message: `${notePath} does not exist in the vault`,
          };
        }
        if (
          typeof this.isMarkdownFile === "function" &&
          !this.isMarkdownFile(sourceFile)
        ) {
          return {
            ok: false,
            code: "split_destination_not_markdown",
            message: `Split destination is not a Markdown note: ${notePath}`,
          };
        }
        source = String((await vault.cachedRead(sourceFile)) || "");
      } catch (_error) {
        return {
          ok: false,
          code: "split_unavailable",
          message: "Vault content updates are unavailable",
        };
      }
    }
    // One clock sample: the carry's `created` date and its birth minute.
    const clock = navTaskInstantClock(this);
    const today = clock.date;
    const settings = {
      linked_from_mentions: loadRelationsLinkedFromMentionsEnabled(),
      linked_from_lines: loadRelationsLinkedFromLinesEnabled(),
      inbox_route: INBOX_NOTE_PATH,
    };
    // Destination pre-read for placement: a daily-note owner carries into
    // its root note (or the inbox), so that note must be in the plan's
    // files map. A missing destination is created at persist time.
    const files = { ...notes, [notePath]: source };
    try {
      const probeLines = taskSplitLines(source);
      const probeStripped = probeLines.map((entry) =>
        taskSplitStripEnding(entry),
      );
      const probeFrontmatter = taskSplitFrontmatterEnd(probeStripped);
      const probeFenced = taskSplitFencedLines(
        probeStripped,
        probeFrontmatter === -1 ? 0 : probeFrontmatter + 1,
      );
      const node =
        taskReqForest(source).find(
          (entry) => entry.lineIndex === line - 1,
        ) || null;
      if (node) {
        const resolved = taskSplitResolveOwner(
          probeLines,
          probeStripped,
          probeFenced,
          notePath,
          {
            ownerLine: node.ownerIndex + 1,
            selection: { kind: "cursor", line: node.ownerIndex + 1 },
          },
        );
        if (!resolved.error) {
          const placement = taskSplitChoosePlacement(
            notePath,
            probeLines,
            resolved.owner,
            INBOX_NOTE_PATH,
          );
          if (placement.path !== notePath) {
            const candidates = [placement.path];
            const withExt = taskSplitPathWithMd(placement.path);
            if (!candidates.includes(withExt)) {
              candidates.push(withExt);
            }
            for (const candidate of candidates) {
              if (Object.prototype.hasOwnProperty.call(files, candidate)) {
                break;
              }
              let editor = null;
              try {
                editor =
                  typeof this.getOpenMarkdownEditorForPath === "function"
                    ? this.getOpenMarkdownEditorForPath(candidate)
                    : null;
                if (editor && typeof editor.getValue === "function") {
                  files[candidate] = String(editor.getValue() || "");
                  break;
                }
              } catch (_editorError) {
                editor = null;
              }
              const file =
                vault && typeof vault.getAbstractFileByPath === "function"
                  ? vault.getAbstractFileByPath(candidate)
                  : null;
              if (file) {
                files[candidate] = String(
                  (await vault.cachedRead(file)) || "",
                );
                break;
              }
            }
          }
        }
      }
    } catch (_error) {
      // The pure planner reports the failure with its typed refusal.
    }
    let linked;
    try {
      linked = await this.planTaskSplitWithLinks(files, (texts, notePaths) =>
        taskSplitPlanCarryReq(texts, {
          notePath,
          line,
          expectedLine: input.expectedLine,
          expectedOwnerPreimage: input.expectedOwnerPreimage,
          today,
          minute: clock.minute,
          taskInstants: clock.api,
          settings,
          notePaths,
        }),
      );
    } catch (_error) {
      return taskSplitError("split_unavailable", TASK_SPLIT_LINKS_UNREAD);
    }
    const { planned } = linked;
    if (!planned.ok) {
      return planned;
    }
    return { ok: true, planned, files: linked.files, sourceEditor, today };
  }
}

// `api.taskSplit` v2 (`docs/develop/plugin-apis.md`): one guarded
// requirement carry, and since v2 one question for several. Never throws; a
// missing plugin answers `unavailable`.
function createTaskSplitApi(plugin) {
  return Object.freeze({
    version: 2,
    async confirmCarries(request) {
      try {
        return await plugin.taskSplitConfirmCarries(request);
      } catch (error) {
        console.error("[bob-navigation-hotkeys] carry TODO check failed", error);
        return { confirmed: false, asked: false, approvals: [] };
      }
    },
    carryReq(request) {
      try {
        if (
          !plugin ||
          typeof plugin.taskSplitCarryReq !== "function"
        ) {
          return Promise.resolve({
            ok: false,
            code: "split_unavailable",
            message: "Task split is unavailable",
          });
        }
        return Promise.resolve()
          .then(() => plugin.taskSplitCarryReq(request || {}))
          .catch(() => ({
            ok: false,
            code: "split_unavailable",
            message: "Task split is unavailable",
          }));
      } catch (_error) {
        return Promise.resolve({
          ok: false,
          code: "split_unavailable",
          message: "Task split is unavailable",
        });
      }
    },
  });
}
