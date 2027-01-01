// A project and its idea note act as one project (bob-cli docs/idea-notes.md):
// parked tasks are residents, offers and verdicts carry the owner's path, and
// each row keeps the path of the note it is really in.

function ideaNoteHomePath(path, owners) {
  const key = String(path || "");
  return (owners instanceof Map && owners.get(key)) || key;
}

function ideaNotePathsOwnedBy(path, owners) {
  const owner = String(path || "");
  return [...(owners instanceof Map ? owners : [])]
    .filter((entry) => entry[1] === owner)
    .map((entry) => entry[0])
    .sort();
}

// Add the residents of the project's idea notes. `notePaths` lists the notes
// that hold them, the project's own first.
function projectWithIdeaNotes(project, noteTexts, owners) {
  if (!project) {
    return project;
  }
  const ideaNotes = ideaNotePathsOwnedBy(project.path, owners);
  const parked = ideaNotes.flatMap((path) =>
    parseTaskDependencyDocument(projectNoteTextFor(noteTexts, path), path)
      .filter((task) => task.blockId !== "prj" && !/^\s*>/.test(task.lineText))
  );
  return {
    ...project,
    tasks: [...project.tasks, ...parked],
    notePaths: [project.path, ...ideaNotes],
  };
}

function projectNotePaths(project) {
  return project && Array.isArray(project.notePaths)
    ? project.notePaths
    : [String(project && project.path || "")];
}

// Look a project up by any of its notes.
function setProjectInfo(projectInfoByPath, project) {
  for (const path of projectNotePaths(project)) {
    projectInfoByPath.set(path, project);
  }
}

// A `^prj` cannot wait for a task of its own project.
function projectOwnsTaskId(project, id) {
  return !!project && project.tasks.some((task) => task.taskId === String(id));
}

function projectHoldsTask(project, task) {
  return !!project && project.tasks.some((candidate) =>
    candidate.line === task.line &&
    String(candidate.path || project.path) === String(task.path || "")
  );
}

// The project's main note sorts before its idea note.
function compareProjectNotePaths(leftPath, rightPath, projectPath) {
  const rank = (path) => String(path || "") === String(projectPath || "") ? 0 : 1;
  return rank(leftPath) - rank(rightPath) ||
    String(leftPath || "").localeCompare(String(rightPath || ""));
}

// A new block ID must be free in both notes of a pair, in any letter case.
function collectPairUsedIds(noteTexts, path) {
  const text = projectNoteTextFor(noteTexts, path);
  const used = collectSuccessorUsedIds(text);
  if (!ideaNoteIsMentioned(text)) {
    return used;
  }
  const held = noteTexts instanceof Map ? noteTexts.keys() : Object.keys(noteTexts || {});
  const partner = ideaNotePartner(
    path,
    (notePath) => ideaNoteFacts(projectNoteTextFor(noteTexts, notePath)),
    new IdeaNotePaths(held),
  );
  for (const id of partner ? collectSuccessorUsedIds(projectNoteTextFor(noteTexts, partner)) : []) {
    used.add(id);
    used.add(id.toLowerCase());
  }
  return used;
}

// How a notice names the project of a parked task, from the idea note alone.
function projectNoticePath(sourceText, path) {
  const { parent } = ideaNoteFacts(sourceText);
  if (!parent) {
    return path;
  }
  return /\.md$/i.test(parent) ? parent : `${parent}.md`;
}
