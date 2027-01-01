// Idea notes in the project rules (bob-cli `docs/idea-notes.md`, "When the
// project is blocked"). A project's tasks live in its own note and its idea
// note. The writers for the two differ: the gesture's own transaction changes
// the project note, and the subtree pass (`217`, `218`) changes the idea note,
// just as it changes a sub-project's note.

// The idea notes of the project at `projectPath`. `notes` is a Map of held
// texts, and `childrenMap` comes from `buildProjectChildrenMap`.
function projectIdeaNotes(projectPath, notes, childrenMap = null) {
  const path = normalizeVaultRelativePath(projectPath);
  const found = new Set();
  const owners = notes instanceof Map ? ideaNoteOwnersAmong(notes) : new Map();
  for (const [ideaNote, owner] of owners) {
    if (owner === path) found.add(ideaNote);
  }
  const listed = childrenMap instanceof Map ? childrenMap.get(path) || [] : [];
  for (const child of listed) {
    if (isProjectIdeaNoteChild(childrenMap, child)) found.add(child);
  }
  return Object.freeze([...found].sort());
}

// Whether `child`, a path in `childrenMap`, is an idea note. An idea note is
// never a sub-project.
function isProjectIdeaNoteChild(childrenMap, child) {
  return Boolean(childrenMap && childrenMap.ideaNotes && childrenMap.ideaNotes.has(child));
}

// Whether `path`, as a link names it, is one of `ideaNotes`.
function isProjectIdeaNoteTarget(path, ideaNotes) {
  const target = normalizeVaultRelativePath(path);
  return (Array.isArray(ideaNotes) ? ideaNotes : []).some((ideaNote) =>
    ideaNote === target ||
    (!target.includes("/") &&
      recoveryMarkdownBasename(ideaNote).toLowerCase() === recoveryMarkdownBasename(target).toLowerCase()),
  );
}

// The owner of each idea note in one stage's notes. A stage asks once per row,
// so the answer is kept for as long as the stage holds the same notes.
const stageIdeaNoteOwners = new WeakMap();

function ideaNoteOwnersInStage(files) {
  if (!(files instanceof Map)) return new Map();
  const kept = stageIdeaNoteOwners.get(files);
  if (kept && kept.size === files.size) return kept.owners;
  const owners = ideaNoteOwnersAmong(files);
  stageIdeaNoteOwners.set(files, { size: files.size, owners });
  return owners;
}

// Why the `^prj` at `projectPath` may not wait on a task in `targetPath`, or
// null. `descendantPaths` is a Set that includes idea notes, and `ideaNotes`
// lists the project's own.
function projectInternalTargetReason(targetPath, projectPath, descendantPaths, ideaNotes) {
  const target = normalizeVaultRelativePath(targetPath);
  const project = normalizeVaultRelativePath(projectPath);
  if (!target) return null;
  if (target === project || (ideaNotes || []).includes(target)) {
    return "inside this project";
  }
  return descendantPaths.has(target) ? "inside a sub-project of this project" : null;
}

// The idea notes of one project among a stage's notes.
function projectIdeaNotesInStage(projectPath, files) {
  const path = normalizeVaultRelativePath(projectPath);
  return Object.freeze(
    [...ideaNoteOwnersInStage(files)]
      .filter(([, owner]) => owner === path)
      .map(([ideaNote]) => ideaNote),
  );
}

// Row keys of the parked tasks that would wait with the project.
function projectIdeaNoteResidentKeys(projectPath, files) {
  const keys = [];
  for (const ideaNote of projectIdeaNotesInStage(projectPath, files)) {
    for (const resident of collectProjectNoteTaskRows(files.get(ideaNote)).residents) {
      const key = resident.blockId && dependencyStageRowKey(ideaNote, resident.blockId);
      if (key) keys.push(key);
    }
  }
  return keys;
}

// The date on a project note's `^prj`, or "".
function projectScheduledOf(content) {
  const { prj } = collectProjectNoteTaskRows(String(content || ""));
  return prj.length === 1 ? readProjectTaskScheduledValue(prj[0].text) : "";
}

// A task parked after it took its project's date keeps following that date. No
// other parked task gets a copy: the project tag already says why it waits.
function carryProjectScheduleToParkedTask(lineText, scheduledBefore, scheduledAfter) {
  if (!scheduledBefore || scheduledBefore === scheduledAfter) return lineText;
  const fields = parseProjectTaskScheduledFields(lineText);
  if (fields.length !== 1 || fields[0].value !== scheduledBefore) return lineText;
  return scheduledAfter
    ? upsertProjectTaskScheduledField(lineText, scheduledAfter, scheduledBefore).line
    : removeProjectTaskScheduledFields(lineText, (field) => field.value === scheduledBefore).line;
}

// What a planned pass did once `wrote` notes landed.
function subtreePassResult(pass, wrote, extra = {}) {
  return Object.freeze({
    blocked: pass.blocked,
    recovered: pass.recovered,
    parkedBlocked: pass.parkedBlocked,
    parkedRecovered: pass.parkedRecovered,
    written: wrote.written,
    skipped: wrote.skipped,
    ideaNotesSkipped: wrote.ideaNotesSkipped,
    ...extra,
  });
}

// Notice suffix for one subtree result. Returns "" when the pass changed
// nothing: a pass that wrote and skipped nothing only re-asserted tags (PDG11).
// Parked tasks count as tasks and never as a sub-project.
function subtreePassNoticeSuffix(result) {
  const safe = result && typeof result === "object" ? result : {};
  const count = (name) => Math.max(0, Math.floor(numericOrDefault(safe[name], 0)));
  if (
    safe.written !== undefined &&
    safe.skipped !== undefined &&
    count("written") + count("skipped") + count("ideaNotesSkipped") === 0
  ) {
    return "";
  }
  const parts = [];
  const add = (name, text) => {
    if (count(name) > 0) parts.push(`· ${text}`);
  };
  add("parkedBlocked", `${formatCountLabel(count("parkedBlocked"), "parked task")} Blocked`);
  add("parkedRecovered", `${formatCountLabel(count("parkedRecovered"), "parked task")} Ready again`);
  add("blocked", `${formatCountLabel(count("blocked"), "sub-project")} Blocked`);
  add("recovered", `${formatCountLabel(count("recovered"), "sub-project")} Ready again`);
  add("skipped", `${formatCountLabel(count("skipped"), "sub-project")} not updated`);
  add("ideaNotesSkipped", `${formatCountLabel(count("ideaNotesSkipped"), "idea note")} not updated`);
  return parts.join(" ");
}
