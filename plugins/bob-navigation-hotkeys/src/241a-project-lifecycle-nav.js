// Task Card and other nav surfaces delegate a lone ^prj cancel to bob-cli
// through ledger-tools api.projectLifecycle v1. Helpers here are pure: they
// never spawn bob or scan the vault for content.

const PROJECT_CANCEL_FALLBACK_CHIP =
  "its open tasks follow on the next projects sync";
const PROJECT_CANCEL_CLOSED_DESTINATION_HINT =
  "project ^prj is closed; reopen the project first";
const PROJECT_CANCEL_ARM_TASK_LIMIT = 15;

function getProjectLifecycleApi(owner) {
  try {
    const app =
      owner && (owner.app || (owner.plugin && owner.plugin.app));
    const plugins = app && app.plugins && app.plugins.plugins;
    const holder = plugins && plugins["bob-ledger-tools"];
    const api = holder && holder.api && holder.api.projectLifecycle;
    if (
      api &&
      Number(api.version) >= 1 &&
      typeof api.capability === "function" &&
      typeof api.preview === "function" &&
      typeof api.cancel === "function"
    ) {
      return api;
    }
  } catch (_error) {
    // Missing or half-loaded ledger-tools is the fallback path.
  }
  return null;
}

function findProjectLifecycleTaskLine(content) {
  const text = String(content || "");
  const { lines } = splitMarkdownContent(text);
  const contexts =
    typeof getMarkdownLineContexts === "function"
      ? getMarkdownLineContexts(text)
      : [];
  for (let line = 0; line < lines.length; line += 1) {
    const context = contexts[line];
    if (context && (context.inFrontmatter || context.inFence)) {
      continue;
    }
    const lineText = String(lines[line] || "");
    if (
      typeof isBlockquotedMarkdownLine === "function" &&
      isBlockquotedMarkdownLine(lineText)
    ) {
      continue;
    }
    if (!isProjectLifecycleTaskLine(lineText)) {
      continue;
    }
    return Object.freeze({
      line,
      text: lineText,
      status: getObsidianTaskCheckboxStatus(lineText),
    });
  }
  return null;
}

function projectPrjIsClosed(content) {
  const found = findProjectLifecycleTaskLine(content);
  if (!found) {
    return false;
  }
  return !OPEN_OBSIDIAN_TASK_STATUSES.has(found.status);
}

function projectCancelOpenRawLine(rawLine) {
  const line = String(rawLine || "");
  if (!isObsidianTaskLine(line)) {
    return false;
  }
  const status = getObsidianTaskCheckboxStatus(line);
  return status !== null && OPEN_OBSIDIAN_TASK_STATUSES.has(status);
}

function describeLoneProjectCancelTarget(picker) {
  if (!picker) {
    return null;
  }
  const fromLine = (rawLine, path, line) => {
    if (!projectCancelOpenRawLine(rawLine) || !isProjectLifecycleTaskLine(rawLine)) {
      return null;
    }
    return Object.freeze({
      path: normalizeVaultRelativePath(path || ""),
      line: Number.isInteger(line) ? line : null,
      fromStatus: getTaskCancelStatusLabel(getObsidianTaskCheckboxStatus(rawLine)),
    });
  };
  if (typeof picker.isLinkSession === "function" && picker.isLinkSession()) {
    const resolved = Array.isArray(picker.linkSession && picker.linkSession.resolved)
      ? picker.linkSession.resolved
      : [];
    const open = resolved.filter((target) =>
      projectCancelOpenRawLine(target && target.rawLine),
    );
    if (open.length !== 1) {
      return null;
    }
    return fromLine(open[0].rawLine, open[0].path, open[0].line);
  }
  if (
    typeof picker.isCountedSession === "function" &&
    picker.isCountedSession() &&
    picker.taskSession &&
    Array.isArray(picker.taskSession.targets)
  ) {
    const open = picker.taskSession.targets.filter((target) =>
      projectCancelOpenRawLine(target && target.rawLine),
    );
    if (open.length !== 1) {
      return null;
    }
    return fromLine(open[0].rawLine, picker.filePath, open[0].line);
  }
  const cursorLine = picker.cursor && Number.isInteger(picker.cursor.line)
    ? picker.cursor.line
    : NaN;
  const content =
    typeof picker.getEditorContent === "function" ? picker.getEditorContent() : "";
  const lines = String(content || "").split(/\r?\n/);
  if (!Number.isInteger(cursorLine) || cursorLine < 0) {
    return null;
  }
  return fromLine(lines[cursorLine] || "", picker.filePath, cursorLine);
}

function projectCancelScopePhrase(openTasks, openSubprojects) {
  const tasks = Math.max(0, Math.floor(numericOrDefault(openTasks, 0)));
  const subs = Math.max(0, Math.floor(numericOrDefault(openSubprojects, 0)));
  const taskPart = tasks === 1 ? "its 1 open task" : `its ${tasks} open tasks`;
  if (subs > 0) {
    const subPart = subs === 1 ? "1 sub-project" : `${subs} sub-projects`;
    return `takes ${taskPart} and ${subPart} with it`;
  }
  return `takes ${taskPart} with it`;
}

function countOpenProjectChildren(app, parentPath) {
  const path = normalizeVaultRelativePath(parentPath);
  if (!path) {
    return 0;
  }
  const vault = app && app.vault;
  const files =
    vault && typeof vault.getMarkdownFiles === "function"
      ? vault.getMarkdownFiles()
      : [];
  const cache = app && app.metadataCache;
  const frontmatterOf = (file) => {
    try {
      const entry =
        cache && typeof cache.getFileCache === "function"
          ? cache.getFileCache(file)
          : null;
      return entry && entry.frontmatter ? entry.frontmatter : null;
    } catch (_error) {
      return null;
    }
  };
  const map = buildProjectChildrenMap(files, frontmatterOf);
  const kids = map && typeof map.get === "function" ? map.get(path) : null;
  return Array.isArray(kids)
    ? kids.filter((kid) => !isProjectIdeaNoteChild(map, kid)).length
    : 0;
}

function projectCancelCascade(report) {
  const cascade = report && report.cascade && typeof report.cascade === "object"
    ? report.cascade
    : {};
  const subprojects = Array.isArray(cascade.subprojects) ? cascade.subprojects : [];
  const rows = Array.isArray(cascade.rows) ? cascade.rows : [];
  return {
    tasks: Math.max(0, Math.floor(numericOrDefault(cascade.tasks, 0))),
    inProgress: Math.max(0, Math.floor(numericOrDefault(cascade.in_progress, 0))),
    next: Math.max(0, Math.floor(numericOrDefault(cascade.next, 0))),
    notes: Math.max(0, Math.floor(numericOrDefault(cascade.notes, 0))),
    subprojects,
    rows,
  };
}

function projectCancelNeedsArming(report) {
  const cascade = projectCancelCascade(report);
  return (
    cascade.subprojects.length > 0 ||
    cascade.notes > 1 ||
    cascade.tasks > PROJECT_CANCEL_ARM_TASK_LIMIT
  );
}

function projectCancelArmingHint(report) {
  const cascade = projectCancelCascade(report);
  if (cascade.subprojects.length > 0) {
    return `↵ again to cancel ${cascade.tasks} tasks across ${cascade.subprojects.length} sub-projects`;
  }
  return `↵ again to cancel ${cascade.tasks} tasks`;
}

function formatProjectCancelStageRows(report, agentStops = [], stranded = []) {
  const cascade = projectCancelCascade(report);
  const projectName =
    report && report.project && report.project.name
      ? String(report.project.name)
      : "project";
  const rows = [];
  const laneBits = [];
  if (cascade.inProgress > 0) {
    laneBits.push(`${cascade.inProgress} In Progress`);
  }
  if (cascade.next > 0) {
    laneBits.push(`${cascade.next} Next`);
  }
  const more = cascade.tasks - cascade.inProgress - cascade.next;
  if (laneBits.length > 0 && more > 0) {
    laneBits.push(`${more} more`);
  }
  const taskWord = cascade.tasks === 1 ? "task" : "tasks";
  rows.push(
    Object.freeze({
      kind: "project-cancel-preview",
      title: `📁 Takes ${cascade.tasks} open ${taskWord} with it`,
      detail: laneBits.join(" · "),
      iconName: "folder",
    }),
  );
  if (cascade.subprojects.length > 0) {
    const subWord = cascade.subprojects.length === 1 ? "sub-project" : "sub-projects";
    rows.push(
      Object.freeze({
        kind: "project-cancel-preview",
        title: `🧩 Across ${cascade.subprojects.length} ${subWord}`,
        detail: cascade.subprojects.map(String).join(" · "),
        iconName: "puzzle",
      }),
    );
  }
  rows.push(...[
    formatProjectCancelAgentRow(agentStops), formatProjectCancelStrandedRow(stranded, cascade.tasks),
  ].filter(Boolean));
  rows.push(
    Object.freeze({
      kind: "project-cancel-preview",
      title: `Each logs 📁 project canceled · ${projectName}`,
      detail: "Alt+] on ^prj restores them all",
      iconName: "scroll-text",
    }),
  );
  const gmailCount = cascade.rows.filter((row) => row && row.gmail).length;
  const refCount = cascade.rows.filter((row) => row && row.ref).length;
  if (gmailCount > 0) {
    const word = gmailCount === 1 ? "task" : "tasks";
    rows.push(
      Object.freeze({
        kind: "project-cancel-preview",
        title: `✉ ${gmailCount} Gmail ${word} · asks before archiving their threads`,
        detail: "",
        tone: "warn",
        iconName: "mail",
      }),
    );
  }
  if (refCount > 0) {
    const word = refCount === 1 ? "task" : "tasks";
    rows.push(
      Object.freeze({
        kind: "project-cancel-preview",
        title: `📚 ${refCount} reading ${word} · their refs become abandoned`,
        detail: "",
        tone: "warn",
        iconName: "book-open",
      }),
    );
  }
  return Object.freeze(rows);
}

function formatProjectCancelNotice(report) {
  const cascade = projectCancelCascade(report);
  const name =
    report && report.project && report.project.name
      ? String(report.project.name)
      : "project";
  const taskWord = cascade.tasks === 1 ? "task" : "tasks";
  const chips = [];
  if (cascade.inProgress > 0) {
    chips.push(`${cascade.inProgress} In Progress`);
  }
  if (cascade.next > 0) {
    chips.push(`${cascade.next} Next`);
  }
  if (cascade.subprojects.length > 0) {
    const subWord =
      cascade.subprojects.length === 1 ? "sub-project" : "sub-projects";
    chips.push(`${cascade.subprojects.length} ${subWord}`);
  }
  const pomodoro = Math.max(
    0,
    Math.floor(numericOrDefault(report && report.pomodoro_links_removed, 0)),
  );
  const dependents = Math.max(
    0,
    Math.floor(numericOrDefault(report && report.dependents_unblocked, 0)),
  );
  if (pomodoro > 0) {
    chips.push(
      `removed ${formatCountLabel(pomodoro, "Pomodoro link")}`,
    );
  }
  if (dependents > 0) {
    chips.push(`unblocked ${formatCountLabel(dependents, "dependent")}`);
  }
  const text = `⊘ Cancelled ${name} · ${cascade.tasks} ${taskWord} with it · Alt+] on ^prj restores them`;
  const withChips = chips.length > 0 ? `${text} · ${chips.join(" · ")}` : text;
  return Object.freeze({ text, chips: Object.freeze(chips), message: withChips });
}

function formatProjectSettleChip(report) {
  const events = Array.isArray(report && report.events) ? report.events : [];
  const canceled = events.filter(
    (event) => event && event.kind === "cascade_canceled",
  );
  let tasks = 0;
  for (const event of canceled) {
    tasks += Math.max(0, Math.floor(numericOrDefault(event.tasks, 0)));
  }
  if (tasks <= 0) {
    const cascade = report && report.cascade;
    tasks = Math.max(0, Math.floor(numericOrDefault(cascade && cascade.tasks, 0)));
  }
  if (tasks <= 0) {
    return "";
  }
  return `took ${formatCountLabel(tasks, "open task")} with it`;
}

function mailCloseTargetsFromProjectCascade(report) {
  const cascade = projectCancelCascade(report);
  const output = [];
  for (const row of cascade.rows) {
    if (!row || row.gmail !== true) {
      continue;
    }
    const path = normalizeVaultRelativePath(String(row.path || ""));
    const line = Math.floor(Number(row.line));
    if (!path || !Number.isInteger(line) || line < 1) {
      continue;
    }
    const lineText = String(row.text || row.lineText || "");
    const before = getObsidianTaskCheckboxStatus(lineText);
    output.push(
      Object.freeze({
        path,
        line,
        lineText,
        before: before || " ",
        after: "-",
      }),
    );
  }
  return Object.freeze(output);
}

function projectCancelSnapshotPaths(report) {
  const images = Array.isArray(report && report.write_images)
    ? report.write_images
    : [];
  const fromImages = [];
  for (const image of images) {
    const path = normalizeVaultRelativePath(String((image && image.path) || ""));
    if (path) {
      fromImages.push(path);
    }
  }
  if (fromImages.length > 0) {
    return Object.freeze([...new Set(fromImages)]);
  }
  const paths = [];
  const projectPath =
    report && report.project
      ? normalizeVaultRelativePath(String(report.project.path || ""))
      : "";
  if (projectPath) {
    paths.push(projectPath);
  }
  for (const row of projectCancelCascade(report).rows) {
    const path = normalizeVaultRelativePath(String((row && row.path) || ""));
    if (path) {
      paths.push(path);
    }
  }
  return Object.freeze([...new Set(paths)]);
}

function projectCancelRefusalMessage(result) {
  if (!result) {
    return "bob could not preview this project cancel.";
  }
  if (result.ok === true && result.report && result.report.refusal) {
    const refusal = result.report.refusal;
    return String(refusal.message || refusal.hint || "bob refused this project cancel.");
  }
  if (result.ok === false) {
    const detail = result.detail ? ` ${result.detail}` : "";
    return String(result.message || "bob could not preview this project cancel.") + detail;
  }
  const report = result.report;
  if (report && report.ok === false && report.refusal) {
    return String(report.refusal.message || report.refusal.hint || "bob refused this project cancel.");
  }
  return "";
}
