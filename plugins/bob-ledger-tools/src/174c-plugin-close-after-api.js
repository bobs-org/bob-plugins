// Bob alone decides what finishes. The reverse index only rules out a
// needless process, attributes receipts and supplies names after a restart.
const CLOSE_AFTER_VERSION = 1;
const CLOSE_AFTER_COMMAND = "bob task close-after";

function closeAfterPolicy(parsed) {
  const relations = parsed?.relations || {};
  const labels = new Set(agentWaitLabelList(relations, "close_after_labels").entries.map(({ key }) => key));
  const replacements = new Set(["merged into"]);
  if (labels.size) {
    // Existing effects take priority, even when they conflict with one another.
    for (const list of AGENT_WAIT_EFFECT_LISTS) {
      for (const { key, moves } of agentWaitLabelList(relations, list).entries) {
        labels.delete(key);
        if (moves || list === "merge_labels") replacements.add(key);
      }
    }
  }
  return { labels, replacements };
}

function closeAfterDecodeHelp(stdout, stderr, exitCode) {
  return (exitCode == null || exitCode === 0) && /\btask[ -]close-after\b/i.test(stdout)
    ? { ok: true, report: { present: true } }
    : { ok: false, code: "unsupported", message: "Update bob to finish waiting tasks." };
}

function closeAfterDecodeReport(stdout, stderr, exitCode) {
  const invalid = { ok: false, code: "bad-report", message: "Could not verify the close-after result." };
  let report;
  try { report = JSON.parse(stdout); } catch (_) { return invalid; }
  if (report?.schema_version !== CLOSE_AFTER_VERSION) return invalid;
  if (report.ok === false || (exitCode != null && exitCode !== 0)) {
    return {
      ok: false, code: report.error?.code || "failed",
      message: report.error?.message || statsFirstLine(stderr) || invalid.message,
      applied: report.applied,
    };
  }
  if (report.ok !== true || typeof report.dry_run !== "boolean" || typeof report.message !== "string" ||
      ![report.tasks, report.closed, report.held, report.waiting, report.applied].every(Array.isArray) ||
      !taskRelateHasWriteScope(report)) return invalid;
  const paths = new Set(report.planned_paths);
  if (report.write_images.length !== paths.size ||
      report.write_images.some((image) => !image.after_sha256) ||
      report.closed.some((row) => !row || !paths.has(row.path) ||
        !Number.isInteger(row.line) || row.line < 1 || typeof row.title !== "string" ||
        typeof row.before !== "string" || typeof row.after !== "string" ||
        /[\r\n]/u.test(row.before + row.after) || row.before === row.after)) return invalid;
  return { ok: true, report };
}

class BobLedgerToolsCloseAfterMixin {
  closeAfterApi() {
    return Object.freeze({
      version: CLOSE_AFTER_VERSION,
      mayClose: (tasks) => {
        const policy = this.agentWaitsRuleMemo?.after;
        if (policy?.labels.size === 0) return false;
        if (!policy || !this.relationIndexState?.ready) return true;
        return this.closeAfterRelated(tasks, true).length > 0;
      },
      closing: (tasks) => this.closeAfterClosing(tasks),
      related: (tasks) => this.closeAfterRelated(tasks, false),
      linkMessage: (sources, target, label) => this.closeAfterLinkMessage(sources, target, label),
      preview: (task) => this.closeAfterRun([task], true),
      apply: (tasks) => this.closeAfterRun(tasks, false),
    });
  }

  // Preview the link, not a finish. Only bob knows whether this is a new
  // edge, which task replaced the target, or whether it is already Done.
  async closeAfterLinkMessage(sources, target, label) {
    if (sources.length === 1 && (!sources[0].blockId || !target?.blockId)) {
      return this.closeAfterDraftMessage(sources[0], target, label);
    }
    const result = await this.apiTaskRelatePreview(sources, target, label);
    if (!result.ok) return "";
    const messages = result.report.relation_updates
      .map((row) => row.close_after_message).filter((text) => typeof text === "string" && text);
    if (messages.length < 2) return messages[0] || "";
    return messages[0] + " · and " + (messages.length - 1) + " more";
  }

  // An open task without an ID can be the unwritten end of a completion
  // draft. Use ~ or ~~ so bob still resolves the other end. No ID is minted.
  async closeAfterDraftMessage(source, target, label) {
    const reverse = !target?.blockId;
    const other = reverse ? source : target;
    const status = reverse ? agentChipLineStatus(target?.rawLine) : source.status;
    const title = reverse ? agentCardTaskTitle(target?.rawLine) : source.text;
    if (!other.blockId || !title || ![" ", "*", "/", "?"].includes(status)) return "";
    const note = JSON.stringify(other.path.replace(/\.md$/u, ""));
    const draft = `${title} ${reverse ? "~~" : "~"}${note}:${other.blockId}|"${label}`;
    const cursor = String(new TextEncoder().encode(draft).length);
    const result = await this.taskRelateSpawn(["capture-complete", "-c", cursor, "-f", "json", "--", draft], {
      commandLabel: "bob capture-complete", decode: taskMergeDecodePlaces,
    });
    const message = result.ok && result.report.relation_close_after?.message;
    // A title containing capture syntax may have been parsed as a directive.
    return typeof message === "string" && message.includes(`“${title}”`) ? message : "";
  }

  // Never flush or rebuild the index here. Walk backwards over replacement
  // links. Only the receipt lookup continues through chains of waiting tasks.
  closeAfterRelated(tasks, firstOpen) {
    const rule = this.agentWaitsRuleMemo?.after;
    if (!rule?.labels.size || !this.relationIndexState) return [];
    const queue = Array.isArray(tasks) ? tasks.slice() : [];
    const seen = new Set();
    const rows = new Map();
    for (const task of queue) {
      if (!task?.path || !task.blockId) continue;
      const key = relationIdentity(task.path, task.blockId);
      if (seen.has(key)) continue;
      seen.add(key);
      for (const edge of this.relationIndexState.reverse.get(key) || []) {
        const label = relationLabelKey(edge.label);
        const source = edge.source;
        if (rule.replacements.has(label)) queue.push(source);
        if (!rule.labels.has(label)) continue;
        if (firstOpen) {
          if (!["DONE", "CANCELLED"].includes(source.status)) return [source];
          continue;
        }
        rows.set(relationTaskLineNumberIdentity(source.path, source.line), {
          ...source, title: agentCardTaskTitle(source.text),
        });
        queue.push(source);
      }
    }
    return Array.from(rows.values());
  }

  // Open tasks that will likely close once `tasks` are Done: a hint for the
  // review walk, from memory alone. A source counts when its only close-after
  // link points straight at one of `tasks`. Chains and tasks that were
  // replaced are left out, and bob can still hold what is listed.
  closeAfterClosing(tasks) {
    const rule = this.agentWaitsRuleMemo?.after;
    const index = this.relationIndexState;
    if (!rule?.labels.size || !index?.ready || !Array.isArray(tasks)) return [];
    const isWaitingLink = (edge) => rule.labels.has(relationLabelKey(edge.label));
    const isReplacement = (edge) => rule.replacements.has(relationLabelKey(edge.label));
    const rows = new Map();
    for (const task of tasks) {
      if (!task?.path || !task.blockId) continue;
      const target = relationIdentity(task.path, task.blockId);
      if ((index.forward.get(target) || []).some(isReplacement)) continue;
      for (const edge of index.reverse.get(target) || []) {
        const { path, blockId, status } = edge.source;
        if (!isWaitingLink(edge) || edge.struck || !blockId) continue;
        if (!status || ["DONE", "CANCELLED"].includes(status)) continue;
        const key = relationIdentity(path, blockId);
        if ((index.forward.get(key) || []).filter(isWaitingLink).length === 1) rows.set(key, { path, blockId });
      }
    }
    return Array.from(rows.values());
  }

  async closeAfterRun(tasks, dryRun) {
    try {
      const refs = taskRelateLocatorList(tasks);
      if (!refs.ok || !refs.locators.length) {
        return { ok: false, code: "missing", message: "Choose a task with a block ID." };
      }
      if (!this.taskRelateIsDesktop()) {
        return { ok: false, code: "desktop_only", message: "Finishing waiting tasks needs the desktop app." };
      }
      // The walk may still be painting the note after continue() resolves.
      const coordinator = this.burstRefreshCoordinator;
      if (coordinator && !await coordinator.afterHolds()) {
        return { ok: false, code: "unloaded", message: "Bob Ledger Tools was unloaded." };
      }
      const saved = await this.projectLifecycleSaveOpenMarkdownViews();
      if (!saved.ok) return saved;
      const path = this.taskRelateResolvedBobPath();
      if (this.closeAfterSupportedPath !== path) {
        const probe = await this.taskRelateSpawn(["task", "close-after", "--help"], {
          decode: closeAfterDecodeHelp, commandLabel: CLOSE_AFTER_COMMAND + " --help",
        });
        if (!probe.ok) return probe;
        this.closeAfterSupportedPath = path;
      }
      const args = ["task", "close-after", dryRun ? "--dry-run" : "-o", "-f", "json", "--", ...refs.locators];
      const result = await this.taskRelateSpawn(args, {
        commandLabel: CLOSE_AFTER_COMMAND, decode: closeAfterDecodeReport,
      });
      if (!result.ok) return result;
      const { report } = result;
      if (report.dry_run !== dryRun || (!dryRun && !await this.closeAfterVerified(report).catch(() => false))) {
        return { ok: false, code: "unverified", applied: report.applied, message: "Check the notes Bob wrote." };
      }
      return result;
    } catch (_) {
      return { ok: false, code: "failed", message: "Could not finish waiting tasks." };
    }
  }

  async closeAfterVerified(report) {
    const applied = new Set(report.applied);
    if (applied.size !== report.planned_paths.length) return false;
    const vault = this.app.vault;
    for (const image of report.write_images) {
      if (!applied.has(image.path)) return false;
      const bytes = vault.adapter?.readBinary
        ? Buffer.from(await vault.adapter.readBinary(image.path))
        : Buffer.from(await vault.read(vault.getAbstractFileByPath(image.path)), "utf8");
      if (snapshotServiceSha256Hex(bytes) !== image.after_sha256) return false;
      const lines = bytes.toString("utf8").replace(/^\uFEFF/, "").split(/\r?\n/);
      if (report.closed.some((row) => row.path === image.path && lines[row.line - 1] !== row.after)) return false;
    }
    return true;
  }
}
