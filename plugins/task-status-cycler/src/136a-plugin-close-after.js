// One bob call per gesture. Walks, the Took settle and a deferred jump
// own the end of their gesture, so they take a single-use callback with them.
function closeAfterNames(rows) {
  const names = rows.slice(0, 2).map((row) => `“${row.title || row.path}”`);
  if (rows.length > 2) names.push(`and ${rows.length - 2} more`);
  return names.join(" · ");
}

function closeAfterRepair(tasks, uncertain) {
  const locators = tasks.map(({ path, blockId }) => {
    const ref = path.replace(/\.md$/, "") + ":" + blockId;
    return /^[a-zA-Z0-9_./:]+$/.test(ref) ? ref : "'" + ref.replace(/'/g, "'\\''") + "'";
  });
  const message = uncertain ? "Check the waiting tasks" : "Waiting tasks stayed open";
  return `The original close stands. ${message}. Run bob task close-after -- ${locators.join(" ")}`;
}

class TaskStatusCyclerCloseAfterMixin {
  async stageCloseAfter(closed, successors, context) {
    const tasks = [...closed, ...(successors?.resolved || [])].filter((task) => task?.path && task.blockId);
    if (!tasks.length) return;
    const batch = context?.closeAfterBatch;
    if (!batch) return this.finishCloseAfter(tasks);
    if (!batch.tasks) {
      batch.tasks = [];
      batch.run = () => {
        const pending = batch.tasks.splice(0);
        if (pending.length) return this.enqueueTaskReferenceMutation(() => this.finishCloseAfter(pending));
      };
    }
    batch.tasks.push(...tasks);
  }

  async finishCloseAfter(identities) {
    const tasks = Array.from(new Map(identities.map((task) => [this.successorReceiptKeysFor(task)[0], task])).values());
    const api = getSuccessorTaskLedgerApi(this.app)?.closeAfter;
    if (!api || api.version < 1) return;
    let message;
    try {
      for (const task of tasks) this.closeAfterReceipts?.delete(this.successorReceiptKeysFor(task)[0]);
      if (!api.mayClose(tasks)) return;
      const result = await api.apply(tasks);
      if (result?.ok && result.report) {
        const report = result.report;
        if (report.closed.length) this.rememberCloseAfter(tasks, report.closed, api);
        message = report.message;
      } else {
        message = closeAfterRepair(tasks, result?.applied?.length || result?.code === "unverified");
      }
    } catch (_) {
      message = closeAfterRepair(tasks, false);
    }
    if (message) {
      try { new Notice(message); } catch (_) {}
    }
  }

  // Keep these receipts for the session, independently of the daily ledger.
  // A Pomodoro or counted gesture can finish independent families at once.
  // Share a row across its triggers so reopening either takes it back once.
  rememberCloseAfter(tasks, closed, api) {
    const store = this.closeAfterReceipts ||= new Map();
    const statuses = closed.map((row) => ({
      path: row.path, title: row.title, blockId: row.block_id, line: row.line,
      before_line: row.before, after_line: row.after,
    }));
    const owners = tasks.map((task) => ({
      key: this.successorReceiptKeysFor(task)[0],
      related: tasks.length > 1 ? api.related?.([task]) || [] : [],
    }));
    for (const owner of owners) store.set(owner.key, []);
    for (const status of statuses) {
      const matches = owners.filter(({ related }) => related.some((source) =>
        source.path === status.path && (status.blockId ? source.blockId === status.blockId : source.line === status.line),
      ));
      // A cold index cannot attribute one row to a single member of a batch.
      // Restore such a row only when all those tasks reopen together.
      if (!matches.length && owners.length > 1) status.requireAll = owners.map(({ key }) => key);
      for (const owner of matches.length ? matches : owners) store.get(owner.key).push(status);
    }
  }

  async takeBackCloseAfter(opened, context) {
    const tasks = (Array.isArray(opened) ? opened : [opened]).filter((task) => task?.blockId);
    if (!tasks.length) return;
    const keys = new Set(tasks.map((task) => this.successorReceiptKeysFor(task)[0]));
    const store = this.closeAfterReceipts;
    const statuses = new Set();
    const missing = [];
    for (const task of tasks) {
      const key = this.successorReceiptKeysFor(task)[0];
      const rows = store?.get(key);
      if (!rows) missing.push(task);
      else for (const row of rows) statuses.add(row);
      store?.delete(key);
    }
    const keep = [];
    const restore = [];
    for (const row of statuses) {
      if (row.requireAll && !row.requireAll.every((key) => keys.has(key))) keep.push(row);
      else restore.push(row);
    }
    const restored = new Set();
    if (restore.length) {
      for (const [key, rows] of store) store.set(key, rows.filter((row) => !statuses.has(row)));
      await this.restoreSuccessorStatuses({ restored }, restore, context);
      keep.push(...restore.filter((row) => !restored.has(row)));
    }
    if (missing.length) {
      // No before-image survives a restart. Name the linked Done tasks,
      // without inferring how they closed or changing any of their lines.
      const api = getSuccessorTaskLedgerApi(this.app)?.closeAfter;
      keep.push(...(api?.related?.(missing) || []).filter((row) => row.status === "DONE"));
    }
    const parts = [];
    if (restored.size) parts.push("↩ Also reopened " + (keep.length ? restored.size : closeAfterNames([...restored])));
    if (keep.length) parts.push("Left unchanged · " + closeAfterNames(keep));
    if (parts.length) new Notice(parts.join("\n"));
  }
}

// With no block ID only the recorded line is safe. An exact line carrying
// its block ID can move within the note, but it must remain unique.
function successorReceiptLineIndex(lines, status) {
  if (status.line && !status.blockId) {
    return lines[status.line - 1] === status.after_line ? status.line - 1 : -1;
  }
  const at = lines.indexOf(status.after_line);
  if (at >= 0 && status.blockId && lines.some((line, i) =>
    i !== at && getTrailingBlockId(line) === status.blockId)) return -1;
  return at;
}
