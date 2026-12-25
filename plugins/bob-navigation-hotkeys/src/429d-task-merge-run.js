// Runs one `bob task merge` for a gesture: save, dry run, merge, Undo. A merge
// from Ctrl+Shift+L and a filing from Send task to… both go through here.
//
// Undo needs the text that every written file had before. Only bob knows which
// files those are: a merge can change Today, a waiting task's note, or an
// album's index. So the files to keep come from the dry run's `planned_paths`,
// and a live run that wrote any other file gets no Undo.
const TASK_MERGE_CHECK_LIMIT = 3;
const TASK_MERGE_MESSAGES = Object.freeze({
  "no-api": "Update Bob Ledger Tools to merge tasks.",
  "editor-conflict":
    "Two open copies of a note differ, so nothing was changed. Close one and try again.",
  "save-failed": "Could not save the open notes, so nothing was changed.",
  unsaved: "An open note has changes that are not saved yet.",
  unread: "Could not read a note that would change, so nothing was changed.",
  changed: "The notes changed while bob was checking. Look at the result and press Enter again.",
  timeout: "bob took too long, so the result is unknown. Check the note before you try again.",
  failed: "bob task merge failed.",
});

function findTaskMergeApi(app) {
  const holder = app && app.plugins && app.plugins.plugins &&
    app.plugins.plugins["bob-ledger-tools"];
  const api = holder && holder.api && holder.api.taskMerge;
  return api && Number(api.version) >= 1 &&
    typeof api.preview === "function" && typeof api.apply === "function"
    ? api
    : null;
}

// The task on a line (0-based) as a merge source: by its block ID, or by the
// stable key that bob gives a task without one. Null when no task is there.
function taskMergeSourceAt(path, contents, lineIndex) {
  const task = taskReqNoteTasks(contents).find((row) => row.lineIndex === lineIndex);
  if (!task) return null;
  if (task.blockId) return { path, blockId: task.blockId };
  const key = reqCloseStableTaskKey(
    path, null, task.description, undefined,
    reqCloseDigestOrdinal(contents, task), sha256HexExactBytes,
  );
  return { path, key };
}

function taskMergeRefusal(code, message = "") {
  return { ok: false, code, message: message || TASK_MERGE_MESSAGES[code] || TASK_MERGE_MESSAGES.failed };
}

function taskMergeDiskRefusal(result) {
  const code = result && result.code;
  return taskMergeRefusal(code === "editor-conflict" || code === "save-failed" ? code : "unread");
}

// Whether every open editor shows what is on disk, which is what bob reads.
// Obsidian's editors have no CRLF, whatever the file has.
async function openNotesAreSaved(app) {
  const open = collectRelationDiskEditorTexts(app, []);
  if (!open.ok) return false;
  for (const [path, { text }] of open.texts) {
    const onDisk = await readVaultDiskText(app, path);
    if (onDisk === null || onDisk.replace(/\r\n/g, "\n") !== text) return false;
  }
  return true;
}

// Ask bob what a merge would do. `request` is `{ sources, into, picks }`, as
// `api.taskMerge` takes them. Bob reads the notes on disk, and any note can
// matter, so every open editor is saved first. Nothing else is written. With
// `save: false`, for a check that nobody asked for, not even that is: when an
// editor has text to save, it stops with `code: "unsaved"`.
async function checkTaskMerge(app, request, options = {}) {
  const api = findTaskMergeApi(app);
  if (!api) return taskMergeRefusal("no-api");
  if (options.save === false) {
    if (!(await openNotesAreSaved(app))) return taskMergeRefusal("unsaved");
  } else {
    const saved = await snapshotVaultDiskPaths(app, [], { save: true });
    if (!saved || saved.ok !== true) return taskMergeDiskRefusal(saved);
  }
  let result = null;
  try {
    result = await api.preview(request.sources, request.into, { picks: request.picks });
  } catch (_error) {
    // Refused below.
  }
  if (!result || result.ok !== true) {
    return taskMergeRefusal(
      (result && result.code) || "failed",
      (result && result.message) || "bob task merge preview failed.",
    );
  }
  return { ok: true, report: result.report };
}

// Whether the files that a dry run would write still hold what it read.
function taskMergeCheckIsCurrent(report, snapshots) {
  const images = relationMoveWriteImageMap(report);
  return snapshots.every((row) => images.has(row.path) &&
    relationMoveHashEquals(images.get(row.path).before_sha256, row.sha256));
}

// Merge, after a dry run (`report`) that the user accepted. When a note changed
// since, bob checks again, and `accepts(newReport)` says whether that result
// still needs no answer from the user. If it does need one, the merge stops
// with `code: "changed"` and the new `report`, and nothing is written.
//
// Resolves `{ ok, code, message, report, undo }`. `ok` means the merge is done;
// a `message` beside it is a problem that came after, such as a failed commit.
// `undo` is there whenever bob wrote a note, even if the run then failed.
async function runTaskMerge(app, request, report, accepts = () => true) {
  const api = findTaskMergeApi(app);
  if (!api) return taskMergeRefusal("no-api");
  let plan = report;
  let kept = null;
  for (let checks = 1; ; checks += 1) {
    kept = await snapshotVaultDiskPaths(app, plan.planned_paths || [], { save: true });
    if (!kept || kept.ok !== true) return taskMergeDiskRefusal(kept);
    if (taskMergeCheckIsCurrent(plan, kept.snapshots)) break;
    const again = await checkTaskMerge(app, request);
    if (!again.ok) return again;
    plan = again.report;
    if (checks >= TASK_MERGE_CHECK_LIMIT || !accepts(plan)) {
      return { ...taskMergeRefusal("changed"), report: plan };
    }
  }
  let result = null;
  try {
    result = await api.apply(request.sources, request.into, request.picks);
  } catch (_error) {
    // Refused below.
  }
  const written = result && result.report;
  if (!written) {
    const code = (result && result.code) || "failed";
    return taskMergeRefusal(code, code === "timeout" ? "" : result && result.message);
  }
  return {
    // Bob leaves the summary out when it could not write every note.
    ok: result.ok === true || typeof written.summary === "string",
    code: result.ok === true ? "" : String(result.code || "failed"),
    message: result.ok === true ? "" : String(result.message || TASK_MERGE_MESSAGES.failed),
    report: written,
    undo: await buildTaskMergeUndo(app, kept.snapshots, written),
  };
}

// `{ ok: true, restores }`, or `{ ok: false, reason }` for the notice.
async function buildTaskMergeUndo(app, snapshots, report) {
  if (!Array.isArray(report.planned_paths)) {
    return { ok: false, reason: "update bob to undo a merge" };
  }
  const undo = await buildVaultUndoRestores(app, snapshots, report);
  if (undo.ok) return undo;
  const path = undo.path || "a note";
  return {
    ok: false,
    reason: undo.code === "unlisted"
      ? `bob also changed ${path}, which its check did not list`
      : `${path} changed during the merge`,
  };
}

// Say what happened, with an Undo button, or with the reason there is none.
function showTaskMergeNotice(plugin, message, undo, options = {}) {
  if (undo && undo.ok === true && undo.restores.length > 0) {
    return plugin.showGuardedUndoNotice(message, undo.restores, options);
  }
  const reason = undo && undo.ok === false ? `No Undo: ${undo.reason}` : "";
  return reason
    ? new Notice([message, reason].filter(Boolean).join("\n"), 15000)
    : new Notice(message);
}
