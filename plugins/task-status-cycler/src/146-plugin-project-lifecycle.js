// Project lifecycle delegation (project-cancel-takes-its-work, cycler phase).
// Single-line Alt+[ into Cancelled and Alt+] out of it on a ^prj go through
// bob's projectLifecycle API. Ranges, transclusions, and rescues settle once
// through it. Without capability, write locally as today with the fallback
// notice. The - → x transition stays a local write followed by a settle.

function cyclerIsPrjLineText(lineText) {
  try {
    if (typeof getTrailingBlockId !== "function") return false;
    const id = getTrailingBlockId(String(lineText || ""));
    return typeof id === "string" && id.toLowerCase() === "prj";
  } catch (_error) {
    return false;
  }
}

function cyclerIsPrjBlockId(blockId) {
  return typeof blockId === "string" && blockId.toLowerCase() === "prj";
}

function cyclerProjectBasename(path) {
  const text = String(path || "").replace(/\\/g, "/");
  const base = text.split("/").pop() || text;
  return base.replace(/\.md$/i, "") || text;
}

function cyclerPluralize(count, singular, plural) {
  return count === 1 ? singular : plural;
}

// Newest Cancel Log entry for the task at `line`: the first list item under
// the direct-child ❌ **CANCEL LOG** header. Returns the entry text or null.
function cyclerNewestCancelLogEntry(sourceText, line) {
  try {
    const lines = String(sourceText || "").split(/\r?\n/);
    if (!Number.isInteger(line) || line < 0 || line >= lines.length) return null;
    const taskIndent = (String(lines[line]).match(/^[ \t]*/) || [""])[0].length;
    let header = -1;
    for (let index = line + 1; index < lines.length; index += 1) {
      const text = String(lines[index] || "");
      if (!text.trim()) continue;
      const indent = (text.match(/^[ \t]*/) || [""])[0].length;
      if (indent <= taskIndent && /^\s*[-*+]/.test(text)) break;
      if (indent <= taskIndent) break;
      if (text.includes("❌") && text.includes("CANCEL LOG")) {
        header = index;
        break;
      }
      if (indent === taskIndent + 1 && /^\s*[-*+]\s+\S/.test(text) && !text.includes("CANCEL LOG")) {
        break;
      }
    }
    if (header === -1) return null;
    const headerIndent = (String(lines[header]).match(/^[ \t]*/) || [""])[0].length;
    for (let index = header + 1; index < lines.length; index += 1) {
      const text = String(lines[index] || "");
      if (!text.trim()) continue;
      const indent = (text.match(/^[ \t]*/) || [""])[0].length;
      if (indent <= headerIndent) return null;
      if (/^\s*[-*+]\s+/.test(text)) return text;
      return null;
    }
    return null;
  } catch (_error) {
    return null;
  }
}

function cyclerProjectGlyphInfo(entryText) {
  const text = String(entryText || "");
  if (!text.includes("📁")) return null;
  if (!text.includes("project canceled")) return null;
  const link = text.match(/\[\[([^\]]+)\]\]/);
  let project = null;
  if (link) {
    const inner = String(link[1] || "");
    const pipe = inner.indexOf("|");
    const alias = pipe === -1 ? "" : inner.slice(pipe + 1).trim();
    const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim();
    const note = target.split("#")[0].trim();
    const stem = note.split("/").pop() || note;
    project = alias || stem.replace(/\.md$/i, "") || null;
  }
  return { entry: text, project };
}

function cyclerRescueGlyphInfo(sourceText, line) {
  const entry = cyclerNewestCancelLogEntry(sourceText, line);
  if (!entry) return null;
  return cyclerProjectGlyphInfo(entry);
}

function cyclerFormatCancelNotice(report) {
  const project = (report && report.project && report.project.name) || "project";
  const cascade = (report && report.cascade) || {};
  const tasks = Number(cascade.tasks) || 0;
  const parts = [`⊘ Cancelled ${project} · ${tasks} ${cyclerPluralize(tasks, "task", "tasks")} with it`, "Alt+] on ^prj restores them"];
  const inProgress = Number(cascade.in_progress) || 0;
  const next = Number(cascade.next) || 0;
  const subs = Array.isArray(cascade.subprojects) ? cascade.subprojects.length : (Number(cascade.subprojects) || 0);
  if (inProgress > 0) parts.push(`${inProgress} In Progress`);
  if (next > 0) parts.push(`${next} Next`);
  if (subs > 0) parts.push(`${subs} ${cyclerPluralize(subs, "sub-project", "sub-projects")}`);
  return parts.join(" · ");
}

function cyclerFormatReopenNotice(report) {
  const project = (report && report.project && report.project.name) || "project";
  const restore = (report && report.restore) || {};
  const tasks = Number(restore.tasks) || 0;
  const still = Number(restore.still_blocked) || 0;
  let text = `↺ Reopened ${project} · ${tasks} ${cyclerPluralize(tasks, "task", "tasks")} restored`;
  if (still > 0) text += ` · ${still} still Blocked`;
  return text;
}

function cyclerShowNoticeText(text) {
  try {
    new Notice(String(text || ""));
  } catch (_error) {
    // Notices are best-effort in headless tests.
  }
}

class TaskStatusCyclerProjectLifecycleMixin {
  cyclerProjectLifecycleApi() {
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const holder = plugins && plugins["bob-ledger-tools"];
      const api = holder && holder.api && holder.api.projectLifecycle;
      if (!api || api.version !== 1) return null;
      if (typeof api.cancel !== "function" || typeof api.reopen !== "function" ||
        typeof api.settle !== "function" || typeof api.capability !== "function") return null;
      return api;
    } catch (_error) {
      return null;
    }
  }

  async cyclerProjectCapability() {
    const api = this.cyclerProjectLifecycleApi();
    if (!api) return { ok: false, code: "unsupported" };
    try {
      return await api.capability();
    } catch (_error) {
      return { ok: false, code: "failed" };
    }
  }

  cyclerShowLifecycleFailure(result, fallback) {
    const message = result && (result.message || (result.refusal && result.refusal.message)) || "";
    const detail = result && (result.detail || (result.refusal && result.refusal.hint)) || "";
    const text = [message, detail].filter(Boolean).join(" · ") || fallback;
    cyclerShowNoticeText(text);
  }

  async cyclerSettleProjectsQuiet() {
    const api = this.cyclerProjectLifecycleApi();
    // Without the versioned API there is nothing to settle through; the
    // fallback notice already told the user the cascade follows on sync.
    if (!api) return { ok: false, code: "unsupported", silent: true };
    let result = null;
    try {
      result = await api.settle();
    } catch (_error) {
      result = { ok: false, code: "failed" };
    }
    if (!result || result.ok !== true) {
      this.cyclerShowLifecycleFailure(result, "Project settle failed · run bob projects sync");
    }
    return result || { ok: false, code: "failed" };
  }

  async cyclerCancelPrjFlow(activePath) {
    const api = this.cyclerProjectLifecycleApi();
    const project = cyclerProjectBasename(activePath);
    // No versioned API (older ledger-tools, mobile, or missing plugin):
    // the caller falls back to the local write with the fallback notice.
    if (!api) {
      return { ok: false, code: "unsupported", project, fallback: true };
    }
    let capability = null;
    try {
      capability = await api.capability();
    } catch (_error) {
      capability = { ok: false, code: "failed", fallback: true };
    }
    if (!capability || capability.ok !== true) {
      return { ok: false, code: (capability && capability.code) || "unsupported", capability, project, fallback: true };
    }
    try {
      return await api.cancel(activePath, "");
    } catch (_error) {
      return { ok: false, code: "failed", project };
    }
  }

  async cyclerReopenPrjFlow(activePath) {
    const api = this.cyclerProjectLifecycleApi();
    const project = cyclerProjectBasename(activePath);
    // No versioned API (older ledger-tools, mobile, or missing plugin):
    // the caller falls back to the local write with the fallback notice.
    if (!api) {
      return { ok: false, code: "unsupported", project, fallback: true };
    }
    let capability = null;
    try {
      capability = await api.capability();
    } catch (_error) {
      capability = { ok: false, code: "failed", fallback: true };
    }
    if (!capability || capability.ok !== true) {
      return { ok: false, code: (capability && capability.code) || "unsupported", capability, project, fallback: true };
    }
    try {
      return await this.reopenThroughBob((digest) => (digest
        ? api.reopen(activePath, { agentTodos: digest })
        : api.reopen(activePath)), TODO_GUARD_CYCLE_KEYS);
    } catch (_error) {
      return { ok: false, code: "failed", project };
    }
  }

  // Single-line ^prj cycle entry: returns true when the transition is a
  // project-lifecycle gesture (^prj into Cancelled, ^prj out of Cancelled to
  // an open lane, or ^prj rescue). The caller must return true without any
  // further local write. Bob and fallback writes happen inside.
  cyclerHandlePrjCycle(editor, view, activePath, taskStatus, nextSymbol) {
    if (!taskStatus || !activePath) return false;
    const lineText = taskStatus.lineText || "";
    if (!cyclerIsPrjLineText(lineText)) return false;
    const source = taskStatus.symbol;
    const intoCancelled = nextSymbol === "-";
    const outOfCancelled = source === "-" && (nextSymbol === " " || nextSymbol === "/" || nextSymbol === "*");
    const doneFromCancelled = source === "-" && nextSymbol === "x";
    if (!intoCancelled && !outOfCancelled && !doneFromCancelled) return false;
    void (async () => {
      if (doneFromCancelled) {
        const wrote = this.setActiveCheckboxStatus(editor, taskStatus, nextSymbol, {
          settlePolicy: TASK_SETTLE_WRITE_POLICY.deferred,
        });
        if (wrote) {
          const identity = this.taskSettleIdentityAtEditorLine(editor, taskStatus.line);
          if (identity) this.scheduleTaskCycleSettle(editor, activePath, identity);
          await this.cyclerSettleProjectsQuiet();
        }
        return;
      }
      if (intoCancelled) {
        const result = await this.cyclerCancelPrjFlow(activePath);
        if (result && result.ok === true && result.report) {
          cyclerShowNoticeText(cyclerFormatCancelNotice(result.report));
          return;
        }
        if (result && result.fallback) {
          const wrote = this.setActiveCheckboxStatus(editor, taskStatus, nextSymbol, {
            settlePolicy: TASK_SETTLE_WRITE_POLICY.deferred,
          });
          if (wrote) {
            const identity = this.taskSettleIdentityAtEditorLine(editor, taskStatus.line);
            if (identity) this.scheduleTaskCycleSettle(editor, activePath, identity);
          }
          const project = (result && result.project) || cyclerProjectBasename(activePath);
          cyclerShowNoticeText(`⊘ Cancelled ${project} locally · its open tasks follow on the next projects sync`);
          return;
        }
        this.cyclerShowLifecycleFailure(result, "Project cancel failed · run bob projects sync");
        return;
      }
      if (outOfCancelled) {
        const result = await this.cyclerReopenPrjFlow(activePath);
        if (result && result.ok === true && result.report) {
          cyclerShowNoticeText(cyclerFormatReopenNotice(result.report));
          return;
        }
        if (result && result.kept) return;
        if (result && result.fallback) {
          const live = await this.askBeforeLocalReopen(
            editor, activePath, taskStatus, nextSymbol, { openingKeys: TODO_GUARD_CYCLE_KEYS },
          );
          if (!live) return;
          const wrote = this.setActiveCheckboxStatus(editor, live.taskStatus, nextSymbol, {
            settlePolicy: TASK_SETTLE_WRITE_POLICY.deferred,
          });
          if (wrote) {
            const identity = this.taskSettleIdentityAtEditorLine(editor, live.taskStatus.line);
            if (identity) this.scheduleTaskCycleSettle(editor, activePath, identity);
          }
          const project = (result && result.project) || cyclerProjectBasename(activePath);
          cyclerShowNoticeText(`↺ Reopened ${project} locally · its tasks follow on the next projects sync`);
          return;
        }
        this.cyclerShowLifecycleFailure(result, "Project reopen failed · run bob projects sync");
      }
    })().catch(() => undefined);
    return true;
  }

  // Non-^prj rescue: Alt+] reopening a row whose newest Cancel Log entry is
  // Bob's 📁 cascade entry. The local write already landed; settle once so
  // the sync clears the residue, then show the rescue nudge.
  cyclerMaybeRescueAfterLocalWrite(sourceText, line, blockId) {
    if (cyclerIsPrjBlockId(blockId)) return false;
    let info = null;
    try {
      info = cyclerRescueGlyphInfo(sourceText, line);
    } catch (_error) {
      info = null;
    }
    if (!info) return false;
    void (async () => {
      await this.cyclerSettleProjectsQuiet();
      const project = info.project || "its project";
      cyclerShowNoticeText(`Reopened inside canceled ${project} · move it out (Ctrl+Shift+M) or reopen the project`);
    })().catch(() => undefined);
    return true;
  }
}
