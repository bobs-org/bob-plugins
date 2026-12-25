// Saved sync copies carry task IDs but are not live tasks. Keep the shared
// Tasks feed stable so downstream memo consumers retain their array identity.
let planBlockTasksConflictCache = new WeakMap();

function isConflictsNotePath(path) {
  return String(path || "")
    .split("/")
    .some((part) => part === "_conflicts");
}

function tasksOutsideConflicts(tasks) {
  if (!Array.isArray(tasks)) return tasks;
  const cached = planBlockTasksConflictCache.get(tasks);
  if (cached && cached.length === tasks.length) return cached.result;

  let filtered = null;
  for (let index = 0; index < tasks.length; index += 1) {
    let isCopy = false;
    try {
      isCopy = isConflictsNotePath(planTaskPath(tasks[index]));
    } catch (_error) {
      // A malformed row remains available to existing tolerant consumers.
    }
    if (isCopy) {
      if (!filtered) filtered = tasks.slice(0, index);
    } else if (filtered) {
      filtered.push(tasks[index]);
    }
  }

  const result = filtered || tasks;
  planBlockTasksConflictCache.set(tasks, { length: tasks.length, result });
  return result;
}

function invalidatePlanBlockTasksConflictCache() {
  planBlockTasksConflictCache = new WeakMap();
}
