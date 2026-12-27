function pomodoroBulletMoveTypePreviewSignature(preview) {
  return JSON.stringify({
    candidates: preview && preview.candidates,
    unresolved: preview && preview.unresolved,
    error: preview && preview.error,
    records: (preview && Array.isArray(preview.records) ? preview.records : []).map((record) => ({
      path: record.path,
      content: record.content,
      line: record.line,
      rawLine: record.rawLine,
      blockId: record.blockId,
      field: record.field,
      effective: record.effective,
    })),
  });
}

function pomodoroBulletMoveCurrentDestinationName(row) {
  if (row && row.kind === "existing") {
    return String(getNormalizedPomodoroEntryName(row.entry) || "").trim();
  }
  return String(row && row.name || "").trim();
}

function pomodoroBulletMoveTypeMode(row, requestedMode) {
  return Boolean(row && (row.kind === "new" || row.kind === "split")) ||
    requestedMode === "retype"
    ? "retype"
    : "merge";
}

async function agreePomodoroBulletMoveSource(api, content, dailyPath, entryLine, typesComplete) {
  const original = String(content || "");
  if (
    typesComplete !== true ||
    !Number.isInteger(entryLine) ||
    !api ||
    typeof api.agreeLedgerEntries !== "function" ||
    !navigationPomodoroThemeAvailable(api)
  ) {
    return original;
  }
  try {
    const outcome = await api.agreeLedgerEntries({
      content: original,
      path: normalizeVaultRelativePath(dailyPath),
      entryLines: [entryLine + 1],
    });
    if (!outcome || typeof outcome.content !== "string") return original;
    if (Array.isArray(outcome.unrepaired) && outcome.unrepaired.some(
      (item) => item && item.code === "unknown_link",
    )) {
      return original;
    }
    return outcome.content;
  } catch (_error) {
    return original;
  }
}

function pomodoroBulletMoveFieldWrite(api, record, plan) {
  if (!plan || !record || !api) {
    return null;
  }
  try {
    if (plan.kind === "set" && typeof api.setTaskTheme === "function") {
      return api.setTaskTheme(record.rawLine, plan.name);
    }
    if (plan.kind === "clear" && typeof api.clearTaskTheme === "function") {
      return api.clearTaskTheme(record.rawLine);
    }
  } catch (_error) {
    return null;
  }
  return null;
}

function pomodoroBulletMoveTypePlanRows(api, preview, destinationName, options = {}) {
  const retype = options.typeMode === "retype";
  const rename = options.typeMode === "rename";
  // Naming an entry grows its name for each question in turn, so every
  // question sees the name so far. Ordinary tasks take the name as typed,
  // never the type a question added to it.
  let grown = destinationName;
  return (Array.isArray(preview && preview.records) ? preview.records : []).map((record) => {
    const question = pomodoroRecordIsQuestion(record);
    const destination = question && (retype || rename) ? grown : destinationName;
    let plan = null;
    try {
      plan = rename
        ? gestureRetypeRenamePlanForTask(api, record, destination, options.tabPick)
        : api.planLanding({
            field: record.field,
            effective: record.effective,
            inherited: record.inherited,
            destination,
            retype,
            ...(options.tabPick && retype ? { tabPick: options.tabPick } : {}),
          });
    } catch (_error) {
      plan = null;
    }
    if (question && plan && plan.kind === "merge") grown = plan.name;
    return Object.freeze({ record, plan });
  });
}

// Task-note writes for one move: each planned type edit, with `confirmation`
// (see `pomodoroMoveTodayConfirmation`) applied on top so a task that needs
// both is written once.
function pomodoroBulletMoveTaskWrites(api, plans, sourcePath, confirmation = null) {
  const local = [];
  const byPath = new Map();
  const edits = new Map();
  const editKey = (record) => `${record.path}\u0000${record.line}`;
  for (const item of plans) {
    const { record, plan } = item;
    if (!plan || (plan.kind !== "set" && plan.kind !== "clear")) {
      continue;
    }
    const text = pomodoroBulletMoveFieldWrite(api, record, plan);
    if (typeof text !== "string") {
      return { valid: false, error: "Task type field could not be planned" };
    }
    edits.set(editKey(record), { record, text, typed: text !== record.rawLine });
  }
  for (const record of confirmation ? confirmation.records : []) {
    const typed = edits.get(editKey(record));
    if (typed && typed.record.content !== record.content) {
      return { valid: false, error: "A linked note changed during preview" };
    }
    edits.set(editKey(record), {
      record,
      text: confirmation.apply(typed ? typed.text : record.rawLine),
      typed: Boolean(typed && typed.typed),
    });
  }
  for (const { record, text, typed } of edits.values()) {
    if (text === record.rawLine) {
      continue;
    }
    const change = Object.freeze({ record, text });
    if (record.path === sourcePath) {
      local.push(change);
      continue;
    }
    let group = byPath.get(record.path);
    if (!group) {
      group = { path: record.path, file: record.file, before: record.content, changes: [], typed: false };
      byPath.set(record.path, group);
    }
    group.typed = group.typed || typed;
    if (group.before !== record.content) {
      return { valid: false, error: "A linked note changed during preview" };
    }
    group.changes.push(change);
  }

  for (const group of byPath.values()) {
    const { lines, lineEnding } = splitMarkdownContent(group.before);
    for (const change of group.changes) {
      if (lines[change.record.line] !== change.record.rawLine) {
        return { valid: false, error: "A linked task changed during preview" };
      }
      lines[change.record.line] = change.text;
    }
    group.after = lines.join(lineEnding);
  }
  return { valid: true, local, groups: [...byPath.values()] };
}

function applyPomodoroBulletMoveLocalTaskWrites(content, changes) {
  let working = String(content || "");
  for (const change of changes) {
    const found = findUniqueLinkPickerTargetLine(
      working,
      change.record.blockId,
      { allowClosed: false },
    );
    if (!found.valid || found.rawLine !== change.record.rawLine) {
      return { valid: false, content: String(content || "") };
    }
    const source = splitMarkdownContent(working);
    source.lines[found.line] = change.text;
    working = source.lines.join(source.lineEnding);
  }
  return { valid: true, content: working };
}

function pomodoroBulletMoveTypeToast(plans, typeMode, destinationName) {
  const rows = Array.isArray(plans) ? plans : [];
  const records = rows.map((item) => item.record).filter(Boolean);
  if (records.length === 0) {
    return "";
  }
  const changed = rows.filter((item) => item.plan && (item.plan.kind === "set" || item.plan.kind === "clear"));
  // A merge keeps every type, so only a question under MEET needs a word.
  const keeps = pomodoroKeptQuestionsText(
    typeMode === "merge" ? rows.filter((item) => item.plan && item.plan.kind === "keep") : rows,
  );
  const kept = keeps ? ` · ${keeps}` : "";
  if (changed.length === 0 && kept) return kept;
  if (changed.length === 0) {
    const names = [...new Set(records.map((record) => record.typeName).filter(Boolean))];
    return names.length === 1
      ? ` · keeps ${names[0]}`
      : " · keeps task types";
  }
  const setPlans = changed.filter((item) => item.plan.kind === "set");
  const clearPlans = changed.filter((item) => item.plan.kind === "clear");
  const names = [...new Set(setPlans.map((item) => item.plan.name).filter(Boolean))];
  if (setPlans.length === changed.length && names.length === 1) {
    return ` · ${changed.length} task${changed.length === 1 ? "" : "s"} now ${names[0]}${kept}`;
  }
  if (clearPlans.length === changed.length && changed.length === 1) {
    return ` · type cleared${kept}`;
  }
  if (clearPlans.length === changed.length) {
    return ` · ${changed.length} task types cleared${kept}`;
  }
  return ` · ${changed.length} task types updated${kept}`;
}

function pomodoroBulletMoveFinalDestinationName(row, keepName) {
  const name = String(keepName || "").trim();
  return name || pomodoroBulletMoveCurrentDestinationName(row);
}

async function pomodoroBulletMoveApplyNoteGroups(plugin, groups) {
  let failed = 0;
  for (const group of groups) {
    if (group.after === group.before) {
      continue;
    }
    try {
      if (typeof plugin.writeLinkPickerNoteChange !== "function") {
        failed += 1;
        continue;
      }
      await plugin.writeLinkPickerNoteChange(
        group.path,
        group.file,
        group.before,
        group.after,
      );
    } catch (_error) {
      failed += 1;
    }
  }
  return failed;
}

async function commitPomodoroBulletMoveWithRetype(plugin, session, row, options = {}) {
  const split = Boolean(row && row.kind === "split");
  const activeView = plugin && typeof plugin.getActiveMarkdownView === "function"
    ? plugin.getActiveMarkdownView()
    : null;
  if (
    !session ||
    !session.editor ||
    typeof session.editor.getValue !== "function" ||
    !activeView ||
    !activeView.file ||
    activeView.file.path !== session.sourcePath ||
    activeView.editor !== session.editor ||
    String(session.editor.getValue() || "") !== session.sourceContent
  ) {
    new Notice(`Source note is no longer active; nothing was ${split ? "split" : "moved"}`);
    return false;
  }
  if (!row || (!split && row.kind !== "existing" && row.kind !== "new")) {
    return false;
  }
  let freshPreview = await resolvePomodoroBulletMoveTypePreview(plugin, session);
  const typePreviewUnavailable = Boolean(freshPreview.error);
  if (typePreviewUnavailable) {
    freshPreview = {
      ...freshPreview,
      api: null,
      candidates: 0,
      records: [],
      sourceRecords: [],
      sourceTypesComplete: false,
      unresolved: 0,
      error: null,
    };
  }
  if (
    options.typePreview &&
    !typePreviewUnavailable &&
    !options.typePreview.error &&
    pomodoroBulletMoveTypePreviewSignature(options.typePreview) !==
      pomodoroBulletMoveTypePreviewSignature(freshPreview)
  ) {
    new Notice("A linked task changed after preview; reopen the picker");
    return false;
  }

  const api = freshPreview.api;
  const typeMode = pomodoroBulletMoveTypeMode(row, options.typeMode);
  const destinationName = pomodoroBulletMoveCurrentDestinationName(row);
  const typePlans = api
    ? pomodoroBulletMoveTypePlanRows(api, freshPreview, destinationName, {
        ...options,
        typeMode,
      })
    : [];
  const usableTypePlans = typePlans.some((item) => !item.plan) ? [] : typePlans;
  const grownName = typeMode === "retype"
    ? pomodoroNameGrownByQuestions(usableTypePlans, destinationName)
    : api && freshPreview.records.length > 0
      ? mergePomodoroBulletMoveTaskTypes(api, freshPreview.records, destinationName).name
      : destinationName;
  const finalDestinationName = pomodoroBulletMoveFinalDestinationName(row, grownName);
  const writes = pomodoroBulletMoveTaskWrites(
    api,
    usableTypePlans,
    normalizeVaultRelativePath(session.sourcePath),
    await pomodoroMoveTodayConfirmation(plugin, session, row),
  );
  if (!writes.valid) {
    new Notice(`${writes.error}; nothing was moved`);
    return false;
  }

  const moveContent = session.sourceContent;
  let plan;
  let destinationLabel;
  if (split) {
    const sourceLines = splitMarkdownContent(session.sourceContent).lines;
    plan = planPomodoroBulletSplit(session.sourceContent, {
      targets: session.discovery.targets,
      sourceEntryLine: session.discovery.entryLine,
      sourceRawLine: String(sourceLines[session.discovery.entryLine] || ""),
      splitName: finalDestinationName,
    });
    destinationLabel = finalDestinationName;
  } else {
    const destination = row.kind === "existing"
      ? { kind: "existing", entryLine: row.entry && row.entry.entryLine }
      : {
          kind: "new",
          name: finalDestinationName,
          preserveSpelling: row.preserveSpelling === true,
        };
    plan = planPomodoroBulletMove(moveContent, {
      targets: session.discovery.targets,
      sourceEntryLine: session.discovery.entryLine,
      destination,
    });
    destinationLabel = row.kind === "existing"
      ? getPomodoroBulletMoveDestinationLabel(row.entry)
      : finalDestinationName;
    if (
      plan.valid &&
      row.kind === "existing" &&
      finalDestinationName !== destinationName
    ) {
      const lines = splitMarkdownContent(plan.after).lines;
      const rename = planPomodoroEntryRename(plan.after, {
        sourceEntryLine: plan.destinationEntryLine,
        sourceRawLine: String(lines[plan.destinationEntryLine] || ""),
        name: finalDestinationName,
        preserveSpelling: true,
      });
      if (!rename.valid) {
        new Notice(`${rename.error}; nothing was moved`);
        return false;
      }
      plan = Object.freeze({ ...plan, after: rename.after });
      destinationLabel = finalDestinationName;
    }
  }
  if (!plan.valid) {
    new Notice(`${plan.error}; nothing was ${split ? "split" : "moved"}`);
    return false;
  }

  let sourceAfter = plan.after;
  const localWrites = applyPomodoroBulletMoveLocalTaskWrites(sourceAfter, writes.local);
  if (!localWrites.valid) {
    new Notice("A linked task changed during the move; nothing was moved");
    return false;
  }
  sourceAfter = localWrites.content;

  sourceAfter = await agreePomodoroBulletMoveSource(
    api,
    sourceAfter,
    session.sourcePath,
    plan.sourceEntryLineFinal,
    freshPreview.sourceTypesComplete,
  );

  const afterLines = splitMarkdownContent(sourceAfter).lines;
  const firstMovedLine = Math.min(
    Math.max(Number.isInteger(plan.firstMovedLine) ? plan.firstMovedLine : 0, 0),
    Math.max(afterLines.length - 1, 0),
  );
  const sourceCursor = normalizePosition(session.cursor) || {
    line: firstMovedLine,
    ch: 0,
  };
  const finalCursor = {
    line: firstMovedLine,
    ch: Math.min(sourceCursor.ch, String(afterLines[firstMovedLine] || "").length),
  };

  let applied = false;
  try {
    applied = applyEditorContentTransaction(
      session.editor,
      session.sourceContent,
      sourceAfter,
      finalCursor,
    );
  } catch (_error) {
    applied = String(session.editor.getValue() || "") === sourceAfter;
  }
  if (!applied || String(session.editor.getValue() || "") !== sourceAfter) {
    new Notice(`Pomodoro bullet ${split ? "split" : "move"} failed; nothing was moved`);
    return false;
  }

  plugin.restoreTaskMoveSourceContext(session);
  const failedGroups = await pomodoroBulletMoveApplyNoteGroups(plugin, writes.groups);
  const notice = split
    ? buildPomodoroBulletSplitNotice(plan, session.discovery)
    : buildPomodoroBulletMoveNotice(plan, session.discovery, destinationLabel);
  if (failedGroups > 0) {
    new Notice(notice + pomodoroMoveIncompleteNotice(writes.groups));
    return true;
  }
  const typeSuffix = pomodoroBulletMoveTypeToast(
    usableTypePlans,
    typeMode,
    finalDestinationName,
  );
  const typeWarningSuffix = !split && row.kind === "new"
    ? navigationPomodoroThemeUnconfiguredNames(api, finalDestinationName)
        .map((name) => ` · ${name} isn't one of your types`)
        .join("")
    : "";
  new Notice(notice + typeSuffix + typeWarningSuffix);
  return true;
}
