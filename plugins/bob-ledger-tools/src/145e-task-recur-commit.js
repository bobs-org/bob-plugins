// Guarded one-write recurring close and reopen reversal (bob-cli-105.8).
const TASK_RECUR_COMMIT_GUARD_MS = 350;
const TASK_RECUR_NOTICE_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const TASK_RECUR_NOTICE_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function taskRecurCommitFailure(code, message) {
  return { ok: false, code, message: String(message || code) };
}

function taskRecurMapPlanKindToCode(kind) {
  switch (String(kind || "")) {
    case "invalid_rule":
      return "recurring_rule_unsupported";
    case "undated":
      return "recurring_undated";
    case "task_not_open":
      return "recurring_not_open";
    case "task_missing":
    case "duplicate_block_id":
    case "malformed_relation":
      return "recurring_block_changed";
    default:
      return "recurring_rule_unsupported";
  }
}

// The Task Card Repeat stage rewrites a rule and, on an undated task, writes
// its first `[scheduled::]`, so both refusals name it as the fix.
const TASK_RECUR_RULE_FIX = "fix the rule with Task Card r (Space r)";

function taskRecurCommitPlanMessage(plan) {
  const message = String(plan && plan.message || "");
  if (plan && (plan.kind === "invalid_rule" || plan.kind === "undated")) {
    const fallback = plan.kind === "undated" ? "recurring task has no date" : "unsupported recurrence rule";
    return message.includes(TASK_RECUR_RULE_FIX)
      ? message
      : `${message || fallback} — ${TASK_RECUR_RULE_FIX}`;
  }
  return message || "recurring close refused";
}

function taskRecurAddIsoDay(iso, days) {
  const match = String(iso || "").match(/^(\d{4})-(\d\d)-(\d\d)$/u);
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  if (Number.isNaN(date.getTime())) return null;
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function taskRecurParseIsoDay(iso) {
  const match = String(iso || "").match(/^(\d{4})-(\d\d)-(\d\d)$/u);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

function taskRecurFormatMonthDay(iso) {
  const parts = taskRecurParseIsoDay(iso);
  if (!parts) return String(iso || "");
  return `${TASK_RECUR_NOTICE_MONTHS[parts.month - 1]} ${parts.day}`;
}

function taskRecurFormatHumanDate(iso, clockDay) {
  if (!iso) return "";
  if (iso === clockDay) return "today";
  if (iso === taskRecurAddIsoDay(clockDay, 1)) return "tomorrow";
  const parts = taskRecurParseIsoDay(iso);
  if (!parts) return String(iso);
  const date = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const weekday = TASK_RECUR_NOTICE_WEEKDAYS[date.getUTCDay()];
  const monthDay = `${TASK_RECUR_NOTICE_MONTHS[parts.month - 1]} ${parts.day}`;
  const clockYear = String(clockDay || "").slice(0, 4);
  return String(parts.year) === clockYear ? `${weekday}, ${monthDay}` : `${weekday}, ${monthDay}, ${parts.year}`;
}

function taskRecurNextDateFromSummary(summary) {
  const dates = summary && summary.next_dates;
  if (!dates || typeof dates !== "object") return null;
  return [dates.start, dates.scheduled, dates.due].filter(Boolean).sort()[0] || null;
}

function taskRecurRecipePhrase(summary) {
  const parts = [];
  const reqs = Number(summary && summary.moved_requirements || 0);
  if (reqs > 0) parts.push(`${reqs} step${reqs === 1 ? "" : "s"}`);
  const subtasks = Number(summary && summary.moved_subtasks || 0);
  if (subtasks > 0) parts.push(`${subtasks} subtask${subtasks === 1 ? "" : "s"}`);
  for (const drawer of summary && Array.isArray(summary.moved_drawers) ? summary.moved_drawers : []) {
    if (drawer) parts.push(String(drawer));
  }
  if (!parts.length) return "";
  if (parts.length === 1) return `${parts[0]} came along`;
  if (parts.length === 2) return `${parts[0]} and ${parts[1]} came along`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]} came along`;
}

function taskRecurKeptPhrase(summary, clockDay) {
  const notes = Number(summary && summary.kept_notes || 0);
  const logs = Number(summary && summary.kept_logs || 0);
  const count = notes + logs;
  if (count <= 0) return "";
  const noun = notes > 0 && logs === 0 ? `note${notes === 1 ? "" : "s"}` : logs > 0 && notes === 0 ? `log${logs === 1 ? "" : "s"}` : "item" + (count === 1 ? "" : "s");
  return `↩ ${taskRecurFormatMonthDay(clockDay)} kept ${count} ${noun}`;
}

function taskRecurFormatCloseNotice(summary, kind, clock) {
  const clockDay = clock && clock.day ? clock.day : String(clock && clock.at || clock || "").slice(0, 10);
  const type = kind && typeof kind === "object" ? String(kind.type || kind.kind || "done").toLowerCase() : String(kind || "done").toLowerCase();
  if (type === "stop" || (summary && summary.stopped)) {
    return `Stopped repeating · ${taskRecurFormatMonthDay(clockDay)} was the last`;
  }
  const next = taskRecurFormatHumanDate(taskRecurNextDateFromSummary(summary), clockDay);
  const nextClause = next ? `next ${next}` : "next";
  const head = type === "skip" || (summary && summary.skipped)
    ? `Skipped ${taskRecurFormatMonthDay(clockDay)} · ${nextClause}`
    : `Done · ${nextClause}`;
  const bits = [head];
  const recipe = taskRecurRecipePhrase(summary);
  if (recipe) bits[0] = `${bits[0]} — ${recipe}`;
  const kept = taskRecurKeptPhrase(summary, clockDay);
  if (kept) bits.push(kept);
  if (summary && summary.still_due) {
    const due = taskRecurFormatHumanDate(taskRecurNextDateFromSummary(summary), clockDay);
    bits.push(`still due ${due || "now"}`);
  }
  return bits.join(" · ");
}

function taskRecurFormatReopenNotice(state) {
  if (state === "spawn_edited") return "Reopened · next occurrence left alone";
  if (state === "pristine") return "Reopened · next occurrence reversed";
  return "Reopened";
}

function taskRecurCommitGuardState(plugin) {
  if (!plugin || typeof plugin !== "object") return { seen: new Map(), last: new Map() };
  if (!plugin.taskRecurCommitGuard || typeof plugin.taskRecurCommitGuard !== "object") {
    plugin.taskRecurCommitGuard = { seen: new Map(), last: new Map() };
  }
  return plugin.taskRecurCommitGuard;
}

function taskRecurCommitBlockKey(path, contents, taskLine) {
  const lines = taskRecurRawLines(contents).map(taskRecurLogical);
  const index = Number.isInteger(taskLine) ? taskLine : 0;
  if (index < 0 || index >= lines.length) return `${path}\u0000${contents}`;
  const end = taskRecurBlockEnd(lines, index, taskRecurIndent(lines[index]));
  return `${path}\u0000${lines.slice(index, end + 1).join("\n")}`;
}

function taskRecurCommitSwallow(plugin, key) {
  const guard = taskRecurCommitGuardState(plugin);
  const now = Date.now();
  const previous = guard.seen.get(key);
  if (previous != null && now - previous < TASK_RECUR_COMMIT_GUARD_MS) {
    return guard.last.get(key) || { ok: true, summary: {}, notice: "", swallowed: true };
  }
  guard.seen.set(key, now);
  return null;
}

function taskRecurCommitRemember(plugin, key, result) {
  const guard = taskRecurCommitGuardState(plugin);
  guard.last.set(key, result && typeof result === "object" ? { ...result, swallowed: true } : result);
}

function taskRecurCommitClock(request) {
  const parsed = taskRecurClock(request || {});
  if (parsed) return parsed;
  const now = new Date();
  const pad = (value) => String(value).padStart(2, "0");
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const minute = `${day}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return taskRecurClock({ clock: minute }) || { day, minute, stamp: `${day} ${pad(now.getHours())}:${pad(now.getMinutes())}` };
}

function taskRecurCommitKind(request) {
  return taskRecurCloseKind(request || {});
}

function taskRecurCommitResolvePath(request) {
  const file = request && request.file;
  if (typeof file === "string" && file) return file;
  if (file && typeof file.path === "string" && file.path) return file.path;
  if (request && typeof request.path === "string") return request.path;
  return "";
}

function taskRecurCommitFindClosedLine(postimage, originalLine, originalText) {
  const lines = taskRecurRawLines(postimage).map(taskRecurLogical);
  const originalId = taskRecurBlockId(originalText);
  if (originalId) {
    const matches = [];
    for (let index = 0; index < lines.length; index += 1) {
      const box = taskRecurCheckbox(lines[index]);
      if (box && ["x", "X", "-"].includes(box.mark) && taskRecurBlockId(lines[index]) === originalId) matches.push(index);
    }
    if (matches.length === 1) return matches[0];
  }
  const description = taskRecurTaskDescription(originalText);
  for (let index = 0; index < lines.length; index += 1) {
    const box = taskRecurCheckbox(lines[index]);
    if (box && ["x", "X", "-"].includes(box.mark) && taskRecurTaskDescription(lines[index]) === description) return index;
  }
  return Math.max(0, Math.min(originalLine, Math.max(lines.length - 1, 0)));
}

function taskRecurCommitFindOpenLine(postimage, originalLine, originalText) {
  const lines = taskRecurRawLines(postimage).map(taskRecurLogical);
  const originalId = taskRecurBlockId(originalText);
  if (originalId) {
    const matches = [];
    for (let index = 0; index < lines.length; index += 1) {
      const box = taskRecurCheckbox(lines[index]);
      if (box && !["x", "X", "-"].includes(box.mark) && taskRecurBlockId(lines[index]) === originalId) matches.push(index);
    }
    if (matches.length === 1) return matches[0];
  }
  return Math.max(0, Math.min(originalLine, Math.max(lines.length - 1, 0)));
}

function taskRecurSettlePostimage(plugin, path, postimage) {
  try {
    if (plugin && typeof plugin.taskSettleNote === "function") {
      const settled = plugin.taskSettleNote({ path, contents: postimage });
      if (settled && typeof settled.contents === "string") return settled.contents;
    }
  } catch (_error) {
    // Settle is folded into the write when the host is available.
  }
  return postimage;
}

function taskRecurApplyEditorPostimage(editor, live, postimage, cursorLine) {
  if (!editor) return { applied: false, via: null };
  const edits = typeof taskSettlePlanContentEdits === "function"
    ? taskSettlePlanContentEdits(live, postimage)
    : { changes: [], oldLines: String(live).split(/\r?\n/u), newLines: String(postimage).split(/\r?\n/u), lineEnding: "\n" };
  const line = Math.max(0, Number.isInteger(cursorLine) ? cursorLine : 0);
  const selection = { from: { line, ch: 0 }, to: { line, ch: 0 } };
  const dispatched = taskSettleDispatchApply(
    editor,
    {
      changes: edits.changes,
      selection,
      oldLines: edits.oldLines,
      newLines: edits.newLines,
      lineEnding: edits.lineEnding,
    },
    { joinHistory: false },
  );
  if (dispatched.via == null && typeof editor.setValue === "function") {
    editor.setValue(postimage);
    if (typeof editor.setCursor === "function") editor.setCursor(line, 0);
    return { applied: true, via: "setValue" };
  }
  return { applied: dispatched.via != null, via: dispatched.via };
}

async function taskRecurApplyVaultPostimage(vault, file, expected, postimage) {
  if (!file || !vault || typeof vault.process !== "function") {
    return { applied: false, changed: false };
  }
  let applied = false;
  let mismatched = false;
  await vault.process(file, (liveText) => {
    if (String(liveText) !== String(expected)) {
      mismatched = true;
      return liveText;
    }
    applied = true;
    return postimage;
  });
  return { applied, mismatched, changed: applied };
}

async function taskRecurCommitReadContents(plugin, request, path) {
  const editor = request && request.editor;
  if (editor && typeof editor.getValue === "function") return String(editor.getValue());
  const file = request && request.file;
  if (file && typeof file.contents === "string") return file.contents;
  if (file && typeof file.content === "string") return file.content;
  const vault = plugin && plugin.app && plugin.app.vault;
  const abstract = typeof file === "object" && file && file.path ? file : vault && typeof vault.getAbstractFileByPath === "function" ? vault.getAbstractFileByPath(path) : null;
  if (vault && abstract) {
    const read = typeof vault.cachedRead === "function" ? vault.cachedRead.bind(vault) : typeof vault.read === "function" ? vault.read.bind(vault) : null;
    if (read) return String(await read(abstract) || "");
  }
  return "";
}

function taskRecurCommitResolveFile(plugin, request, path) {
  const file = request && request.file;
  if (file && typeof file === "object" && file.path) return file;
  const vault = plugin && plugin.app && plugin.app.vault;
  if (vault && typeof vault.getAbstractFileByPath === "function" && path) return vault.getAbstractFileByPath(path);
  return null;
}

async function taskRecurCommitWrite(plugin, request, live, postimage, cursorLine) {
  const editor = request && request.editor;
  if (editor && typeof editor.getValue === "function") {
    const current = String(editor.getValue());
    if (current !== live) return { ok: false, code: "recurring_block_changed", message: "the recurring task block changed before the write" };
    const applied = taskRecurApplyEditorPostimage(editor, live, postimage, cursorLine);
    if (!applied.applied) return { ok: false, code: "recurring_block_changed", message: "the recurring close could not be applied to the editor" };
    return { ok: true, via: applied.via };
  }
  const path = taskRecurCommitResolvePath(request);
  const vault = plugin && plugin.app && plugin.app.vault;
  const file = taskRecurCommitResolveFile(plugin, request, path);
  const written = await taskRecurApplyVaultPostimage(vault, file, live, postimage);
  if (written.mismatched) return { ok: false, code: "recurring_block_changed", message: "the recurring task block changed before the write" };
  if (!written.applied) return { ok: false, code: "recurring_block_changed", message: "the recurring close could not be written" };
  return { ok: true, via: "vault.process" };
}

async function taskRecurCommitClose(plugin, api, request) {
  try {
    const req = request && typeof request === "object" ? request : {};
    const path = taskRecurCommitResolvePath(req);
    const line = Number.isInteger(req.line) ? req.line : Number.isInteger(req.taskLine) ? req.taskLine : 0;
    const live = await taskRecurCommitReadContents(plugin, req, path);
    const key = taskRecurCommitBlockKey(path, live, line);
    const swallowed = taskRecurCommitSwallow(plugin, key);
    if (swallowed) return swallowed;
    const clock = taskRecurCommitClock(req);
    const kind = taskRecurCommitKind(req);
    const usedIds = api && typeof api.archiveUsedIds === "function" ? await api.archiveUsedIds({ path, contents: live }) : [];
    const autoLink = req.autoLink || req.auto_link || (api && typeof api.autoLinkScope === "function" ? api.autoLinkScope() : "smart");
    const plan = taskRecurPlanClose({
      contents: live,
      taskLine: line,
      kind,
      clock: clock.minute,
      autoLink,
      usedIds: [...(Array.isArray(usedIds) ? usedIds : []), ...ideaNoteReservedIds(path)],
    });
    if (!plan || plan.ok !== true) {
      const failure = taskRecurCommitFailure(taskRecurMapPlanKindToCode(plan && plan.kind), taskRecurCommitPlanMessage(plan));
      return failure;
    }
    const originalText = taskRecurRawLines(live).map(taskRecurLogical)[line] || "";
    const settled = taskRecurSettlePostimage(plugin, path, plan.postimage);
    const cursorLine = taskRecurCommitFindClosedLine(settled, line, originalText);
    const written = await taskRecurCommitWrite(plugin, req, live, settled, cursorLine);
    if (!written.ok) return written;
    const notice = taskRecurFormatCloseNotice(plan.summary, kind, clock);
    const result = {
      ok: true,
      summary: plan.summary,
      notice,
      lineDelta: cursorLine - line,
      closedLine: cursorLine,
      via: written.via,
    };
    taskRecurCommitRemember(plugin, key, result);
    return result;
  } catch (error) {
    return taskRecurCommitFailure("recurring_block_changed", error && error.message ? error.message : "the recurring close failed");
  }
}

function taskRecurReopenNOnly(contents, closedLine, clock) {
  const raw = taskRecurRawLines(contents);
  const lines = raw.map(taskRecurLogical);
  if (closedLine < 0 || closedLine >= lines.length) return contents;
  const reopened = taskRecurReopenLine(lines[closedLine]);
  raw[closedLine] = `${reopened}${taskRecurEol(raw[closedLine])}`;
  return taskRecurReopenLog(raw.join(""), closedLine, clock.stamp);
}

async function taskRecurCommitReopenReversal(plugin, api, request) {
  try {
    const req = request && typeof request === "object" ? request : {};
    const path = taskRecurCommitResolvePath(req);
    const line = Number.isInteger(req.line) ? req.line : Number.isInteger(req.closedLine) ? req.closedLine : 0;
    const live = await taskRecurCommitReadContents(plugin, req, path);
    // `expected` is the note a caller showed the user; reopen nothing else.
    if (typeof req.expected === "string" && req.expected !== live) {
      return taskRecurCommitFailure("recurring_block_changed", "the recurring task block changed before the write");
    }
    const key = `reopen\u0000${taskRecurCommitBlockKey(path, live, line)}`;
    const swallowed = taskRecurCommitSwallow(plugin, key);
    if (swallowed) return swallowed;
    const clock = taskRecurCommitClock(req);
    const reversal = taskRecurPlanReopenReversal({
      contents: live,
      closedLine: line,
      clock: clock.minute,
      autoLink: req.autoLink || req.auto_link || (api && typeof api.autoLinkScope === "function" ? api.autoLinkScope() : "smart"),
    });
    const originalText = taskRecurRawLines(live).map(taskRecurLogical)[line] || "";
    let postimage = live;
    let state = reversal && reversal.state ? reversal.state : "no_spawn";
    if (state === "pristine" && reversal.postimage) {
      postimage = reversal.postimage;
    } else {
      postimage = taskRecurReopenNOnly(live, line, clock);
      if (state !== "spawn_edited") state = "no_spawn";
    }
    const settled = taskRecurSettlePostimage(plugin, path, postimage);
    const cursorLine = taskRecurCommitFindOpenLine(settled, line, originalText);
    const written = await taskRecurCommitWrite(plugin, req, live, settled, cursorLine);
    if (!written.ok) return written;
    const notice = taskRecurFormatReopenNotice(state);
    const result = {
      ok: true,
      state,
      notice,
      closedLine: cursorLine,
      via: written.via,
      ...(state === "spawn_edited" ? { code: "recurring_spawn_edited" } : {}),
    };
    taskRecurCommitRemember(plugin, key, result);
    return result;
  } catch (error) {
    return taskRecurCommitFailure("recurring_block_changed", error && error.message ? error.message : "the recurring reopen failed");
  }
}
