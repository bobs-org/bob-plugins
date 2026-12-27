// Pure batch snooze planner: chains snoozeMutationPlanner.plan over eligible
// targets in document order, feeding each path's latest postimage into the
// next step. Relocates every task by its unique ^block before planning so
// line shifts from consumed links, inserted Snoozed rows, or a daily-note
// task stay correct. One missing or duplicated block, or any planner
// refusal, refuses the whole batch and names that target.

function snoozeMutationFindUniqueBlockLine(contents, block) {
  const id = String(block == null ? "" : block);
  if (!/^[A-Za-z0-9-]+$/.test(id)) return null;
  const escaped = id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const suffix = new RegExp("\\^" + escaped + "\\s*$");
  const lines = String(contents == null ? "" : contents).split(/\r\n|\r|\n/);
  const matches = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = String(lines[index] || "");
    if (!suffix.test(line)) continue;
    if (!/^\s*[-*+]\s+\[[^\]]*\]/.test(line)) continue;
    matches.push(index);
  }
  return matches.length === 1 ? matches[0] : null;
}

function snoozeMutationPlanBatch(input) {
  const request = input && typeof input === "object" ? input : {};
  const targets = Array.isArray(request.targets) ? request.targets : [];
  const dailyPath = snoozeMutationPath(request.dailyPath || request.dayPath) || "daily.md";
  const originals = new Map();
  const current = new Map();
  const seed = (path, text) => {
    const key = snoozeMutationPath(path);
    if (!key || originals.has(key)) return;
    const value = String(text == null ? "" : text);
    originals.set(key, value);
    current.set(key, value);
  };
  seed(dailyPath, request.day);
  const failed = (reason, failedTarget) => ({
    ok: false,
    plans: [],
    operations: [],
    refusal: reason || "unavailable",
    failedTarget: failedTarget || null,
  });
  if (targets.length === 0) return failed("missing_task", null);

  for (const entry of targets) {
    const task = entry && entry.task && typeof entry.task === "object" ? entry.task : null;
    if (!task) return failed("missing_task", null);
    const taskPath = snoozeMutationPath(task.path || task.route);
    if (taskPath && taskPath !== dailyPath) seed(taskPath, task.contents);
  }

  const operations = [];
  for (const entry of targets) {
    const task = entry && entry.task && typeof entry.task === "object" ? entry.task : {};
    const taskPath = snoozeMutationPath(task.path || task.route) || dailyPath;
    const inDaily = taskPath === dailyPath;
    const taskContents = inDaily ? current.get(dailyPath) : current.get(taskPath);
    const dayContents = current.get(dailyPath);
    if (typeof taskContents !== "string" || typeof dayContents !== "string") {
      return failed("stale", task);
    }
    const block = String(task.block || task.blockId || request.newBlockId || "");
    const relocated = snoozeMutationFindUniqueBlockLine(taskContents, block);
    if (relocated == null) return failed("stale", task);
    let planned = null;
    try {
      planned = snoozeMutationPlanner.plan({
        action: "add",
        when: request.when,
        day: dayContents,
        dailyPath,
        task: {
          ...task,
          path: taskPath,
          route: task.route || taskPath,
          contents: taskContents,
          line: relocated + 1,
        },
        newBlockId: request.newBlockId || "",
        identities: request.identities,
        resolveIdentity: request.resolveIdentity,
        clock: request.clock,
        nowInstant: request.nowInstant,
        freshDateText: request.freshDateText,
        stampLine: request.stampLine,
        keepLine: request.keepLine,
        planTargetTaskUpdate: request.planTargetTaskUpdate,
      });
    } catch (_) {
      planned = null;
    }
    if (!planned || planned.ok !== true) {
      return failed((planned && planned.refusal) || "unavailable", task);
    }
    operations.push(planned.operation || null);
    for (const plan of planned.plans || []) {
      if (!plan || typeof plan.path !== "string") continue;
      const path = snoozeMutationPath(plan.path);
      if (!originals.has(path)) seed(path, plan.preimage);
      current.set(path, plan.postimage);
    }
  }

  const plans = [];
  for (const [path, postimage] of current) {
    plans.push({
      path,
      preimage: originals.get(path),
      postimage,
    });
  }
  return {
    ok: true,
    plans,
    operations,
    refusal: null,
    failedTarget: null,
  };
}

Object.assign(module.exports.helpers, {
  snoozeMutationFindUniqueBlockLine,
  snoozeMutationPlanBatch,
});
