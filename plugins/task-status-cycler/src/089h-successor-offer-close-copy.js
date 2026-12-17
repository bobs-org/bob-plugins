// Shared SV1–SV27 copy for cycler close descriptors (bob-cli owns the
// vectors; this file copies the cancel/project suffix byte for byte).

function successorOfferCloseDisplayFromOffer(offer) {
  const text = String(offer && offer.text || "").trim();
  return text || "task";
}

function successorOfferCloseTaskDisplay(task) {
  try {
    const text = successorDisplayText(task, task && task.globalFilter || "#task");
    return String(text || "").trim() || "task";
  } catch (_error) {
    return String(task && task.text || "task").trim() || "task";
  }
}

function successorOfferCloseStatusName(status) {
  if (status === "?") return "Blocked";
  if (status === "*") return "Next";
  if (status === "/") return "In Progress";
  if (status === " ") return "Ready";
  if (status === "x" || status === "X") return "Done";
  if (status === "-") return "Cancelled";
  return "Unknown";
}

function successorOfferCloseRefusalDescriptor(reason, text, status) {
  const subject = String(text || "task").trim() || "task";
  let why = "Changed since the card opened — reopen to see the current row";
  if (reason === "new_task") {
    why = `“${subject}” is new in this capture — drop it from the draft instead`;
  } else if (reason === "recurring") {
    why = `“${subject}” repeats — close it with \`!\` so Bob writes the next occurrence`;
  } else if (reason === "status") {
    why = `“${subject}” is ${successorOfferCloseStatusName(status)} — only open tasks close here`;
  }
  return { complete: false, cancel: false, why, unblocks: 0 };
}

// Open tasks the close leaves open (bob-cli `open_scope_count`). Only real
// tasks count: requirement lines are met or moot with their owner and are
// never open subtasks or project tasks (SV25, docs/task-requirements.md).
function successorOfferCloseOpenScopeCount(path, lineIndex, blockId, noteTexts) {
  const noteText = noteTexts instanceof Map ? noteTexts.get(String(path || "")) : null;
  if (typeof noteText !== "string") return 0;
  const lines = noteText.split(/\r?\n/);
  if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= lines.length) return 0;
  const isOpen = (symbol) => [" ", "/", "*", "?"].includes(symbol);
  if (successorIsProjectTask(blockId)) {
    const reqLines = new Set(taskReqForest(noteText, { globalFilter: TASKS_GLOBAL_FILTER }).map((row) => row.lineIndex));
    const tasks = [
      ...tasksFromDocuments([{ path, text: noteText }]),
      ...successorKeepMovingReferenceTasks(noteText, path),
    ];
    const unique = new Map(tasks.map((task) => [`${task.path}\0${task.line}`, task]));
    return [...unique.values()].filter((task) =>
      Number(task.line) !== lineIndex && isOpen(task.status) && !reqLines.has(Number(task.line)),
    ).length;
  }
  // Deeper lines up to the first nonblank line at or above the task's
  // indentation (`child_block_end_line`), counting parsed tasks only.
  const parentIndent = taskReqIndentLength(lines[lineIndex]);
  let count = 0;
  for (let line = lineIndex + 1; line < lines.length; line += 1) {
    const text = lines[line];
    if (taskReqIsBlank(text)) continue;
    if (taskReqIndentLength(text) <= parentIndent) break;
    const status = getTaskStatusForLine(text, line);
    if (status && isOpen(status.symbol)
      && taskReqCarriesGlobalFilter(taskReqListItemBody(text) || "", TASKS_GLOBAL_FILTER)) count += 1;
  }
  return count;
}

function successorOfferCloseScopeNote(task, context) {
  const count = successorOfferCloseOpenScopeCount(
    task.path,
    task.line,
    task.blockId,
    context.noteTexts,
  );
  if (count <= 0) return "";
  if (successorIsProjectTask(task.blockId)) {
    return count === 1
      ? `· its ${count} open task stays open`
      : `· its ${count} open tasks stay open`;
  }
  return count === 1
    ? `· its ${count} open subtask stays open`
    : `· its ${count} open subtasks stay open`;
}

function successorOfferCloseSubprojectCount(task, context) {
  try {
    const noteTexts = context && context.noteTexts;
    const noteText = noteTexts instanceof Map ? noteTexts.get(String(task.path || "")) : null;
    if (typeof noteText !== "string") return 0;
    const lines = noteText.split(/\r?\n/);
    if (typeof projectChildCache === "function") {
      const cache = projectChildCache(lines);
      if (cache && cache.source === "damaged") return null;
      if (cache && Array.isArray(cache.rows)) {
        return cache.rows.filter((row) => row && row.open).length;
      }
    }
    if (typeof projectOpenChildCount === "function") {
      return projectOpenChildCount(lines, task.line, {});
    }
    return 0;
  } catch (_error) {
    return 0;
  }
}

function successorOfferCloseCancelScopeNote(task, context) {
  const scope = successorOfferCloseScopeNote(task, context);
  if (!successorIsProjectTask(task.blockId)) return scope;
  const open = successorOfferCloseOpenScopeCount(
    task.path,
    task.line,
    task.blockId,
    context.noteTexts,
  );
  const subs = successorOfferCloseSubprojectCount(task, context);
  if (subs == null) return "";
  if (open + subs <= 0) return "";
  const tasks = open === 1 ? "its 1 open task" : `its ${open} open tasks`;
  if (subs <= 0) return `· takes ${tasks} with it`;
  return `· takes ${tasks} and ${subs === 1 ? "1 sub-project" : `${subs} sub-projects`} with it`;
}

function successorOfferCloseConsequences(task, group, simulation) {
  const display = successorOfferCloseTaskDisplay(task);
  const status = successorOfferCloseStatusName(task.status);
  const isProject = group === "project_finished" && successorIsProjectTask(task.blockId);
  let doneBase;
  if (isProject) {
    const file = String(task.path || "").split("/").pop() || "";
    const project = file.replace(/\.md$/i, "") || display;
    doneBase = `✓ Finishes ‹${project}› · ${status} → Done`;
  } else {
    doneBase = `✓ Completes “${display}” · ${status} → Done`;
  }
  const cancelBase = `⊘ Cancels “${display}” · ${status} → Cancelled`;
  const suffix = String(simulation && simulation.suffix || "");
  const scopeContext = simulation.context || { noteTexts: new Map() };
  return {
    complete: `${doneBase}${suffix}`,
    cancel: `${cancelBase}${suffix}`,
    scopeNote: successorOfferCloseScopeNote(task, scopeContext),
    cancelScopeNote: successorOfferCloseCancelScopeNote(task, scopeContext),
  };
}
