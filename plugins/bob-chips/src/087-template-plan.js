// What a template would add right now: its tasks from the store's list, and
// whether each exists from Obsidian's index. This follows the lookup of
// `bob templates` (`src/native/task_templates/lookup.rs` in bob-cli), which
// looks again when it adds.

// Where capture puts a task that names no note.
const TEMPLATE_INBOX = "mac_inbox.md";
const TEMPLATE_CLOSED_STATUSES = new Set(["x", "X", "-"]);

// The index of the note at `path`: null when there is no such note, and
// undefined when Obsidian has not read it yet.
function templateNoteIndex(app, path) {
  const file = app.vault.getAbstractFileByPath(path);
  if (!file) return null;
  return app.metadataCache.getFileCache(file) || undefined;
}

// What the indexed note has under a block ID: `{ kind, line, blockId }` or
// null. `kind` is "open", "closed", or "other" for something that is not a
// task. An open task speaks for an ID that several lines share.
function templateFindId(index, blockId) {
  const id = blockId.toLowerCase();
  const lineOf = (item) => item.position.start.line;
  const taskLines = new Set((index.tags || []).filter((tag) => tag.tag.toLowerCase() === "#task").map(lineOf));
  const hits = (index.listItems || [])
    .filter((item) => item.id && item.id.toLowerCase() === id)
    .map((item) => {
      const isTask = item.task !== undefined && taskLines.has(lineOf(item));
      const kind = !isTask ? "other" : TEMPLATE_CLOSED_STATUSES.has(item.task) ? "closed" : "open";
      return { kind, line: lineOf(item), blockId: item.id };
    });
  for (const kind of ["open", "closed", "other"]) {
    const hit = hits.find((item) => item.kind === kind);
    if (hit) return hit;
  }
  const block = (index.blocks || {})[id];
  return block ? { kind: "other", line: lineOf(block), blockId } : null;
}

// Where one task stands: `{ state, path, blockId, line }`. `state` is one of
// bob's, or "blocked" when something else has the ID.
function templateStanding(app, task, path, archive) {
  if (!task.block_id) return { state: "always", path };
  for (const [place, isArchive] of [[path, false], [archive, true]]) {
    const index = place ? templateNoteIndex(app, place) : null;
    // Bob read the note, so its answer holds until Obsidian has read it too.
    if (index === undefined && (task.path || path === TEMPLATE_INBOX)) {
      const at = task.state === "archived" ? archive : path;
      return { state: task.state, path: at, blockId: task.block_id };
    }
    const found = index ? templateFindId(index, task.block_id) : null;
    if (!found) continue;
    const state = found.kind === "other" ? "blocked" : isArchive ? "archived" : found.kind;
    return { state, path: place, blockId: found.blockId, line: found.line };
  }
  return { state: "missing", path };
}

// The archive that a note's `done_tasks` property names.
function templateArchive(app, path) {
  const index = templateNoteIndex(app, path);
  const target = index && index.frontmatter && index.frontmatter.done_tasks;
  if (typeof target !== "string" || !target) return null;
  return /\.[^/.]+$/.test(target) ? target : `${target}.md`;
}

// `path` when tasks without a note may go to the open note: an area or project
// note at the top of the vault, with a name that capture can take.
function templateHome(app, path) {
  if (!path || !/^[a-z0-9_-]+\.md$/.test(path)) return null;
  const index = templateNoteIndex(app, path);
  const type = index && index.frontmatter && index.frontmatter.type;
  const isHome = /^(\[\[)?(area|project)(\|[^\]]*)?(\]\])?$/.test(String(type || "").trim());
  return isHome ? path : null;
}

function templateNoteName(path) {
  return path.replace(/\.md$/, "").replace(/^.*\//, "");
}

// Bob's messages about a template, with the draft line they are about.
function templateMessage(row) {
  const message = templateSentence(row.message);
  return row.line ? `Line ${row.line}: ${message}` : message;
}

// `note` is the path of the open note, or null. Frozen:
//   tasks     { title, note, state, isAdded, isAgent, waits } in draft order;
//             `waits` has texts such as "starts after Summarize 2026-12-27"
//   missing   how many tasks adding the template creates
//   agents    how many of those start an agent
//   problem   why nothing can be added, or null
//   warnings  what bob warns about
//   into      the note for tasks that name none, or null for the inbox
//   last      { path, blockId } of the last task that exists, or null
function templatePlan(app, template, note, fromChip = false) {
  // A chip explicitly names its own source note as --into. Bob ignores
  // --into for routed tasks and validates the destination for the rest.
  const into = fromChip ? note : template.tasks.some((task) => !task.path) ? templateHome(app, note) : null;
  const places = template.tasks.map((task) => {
    const path = task.path || into || TEMPLATE_INBOX;
    const archive = task.path ? task.archive : templateArchive(app, path);
    return templateStanding(app, task, path, archive);
  });
  const isFinished = (wait) => template.tasks.some((task, at) => (
    wait.block_id && task.block_id === wait.block_id && task.route === wait.route
      && ["closed", "archived"].includes(places[at].state)
  ));
  const tasks = template.tasks.map((task, at) => {
    const { state, path } = places[at];
    const isAdded = state === "missing" || state === "always";
    // Bob leaves out a link to a task that is finished.
    const waits = isAdded ? task.waits_for.filter((wait) => !isFinished(wait)) : [];
    return copyChipFreeze({
      title: task.title,
      note: templateNoteName(path),
      state,
      isAdded,
      isAgent: isAdded && (task.agent === undefined ? template.agents : task.agent),
      waits: waits.map((wait) => `${wait.label} ${wait.title || `${wait.route}:${wait.block_id}`}`),
    });
  });
  const blocked = places.find((place) => place.state === "blocked");
  // The index is newer than the list about the notes.
  const refusal = template.problems.find((problem) => problem.code !== "id_not_a_task");
  let problem = refusal ? templateMessage(refusal) : null;
  if (!problem && blocked) {
    problem = `^${blocked.blockId} is on line ${blocked.line + 1} of ${blocked.path}, which is not a task.`;
  }
  const last = [...places].reverse().find((place) => ["open", "closed", "archived"].includes(place.state));
  return copyChipFreeze({
    id: template.id,
    name: template.name,
    key: template.key,
    tasks: copyChipFreeze(tasks),
    missing: tasks.filter((task) => task.isAdded).length,
    agents: tasks.filter((task) => task.isAgent).length,
    problem,
    warnings: template.warnings.map(templateMessage),
    into,
    last: last ? copyChipFreeze({ path: last.path, blockId: last.blockId }) : null,
  });
}
