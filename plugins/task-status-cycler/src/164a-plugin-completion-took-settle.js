// Ledger-only Took commit and its same-day, session-only take-back receipt.
// The close gesture owns the task write; this mixin runs after that write and
// only asks Bob to settle the already-Done identity into today's ledger.
const CYCLER_TOOK_COMMIT_TIMEOUT_MS = 12000;
const CYCLER_TOOK_COMMIT_MAX_BUFFER = 2 * 1024 * 1024;

function cyclerTookCaptureCommitArgs(identity, answer, optionWindow) {
  const token = cyclerTookCaptureToken(identity);
  if (!token) return null;
  const args = ["capture", "-T", String(answer)];
  if (String(answer) !== "0") {
    const expected = String(optionWindow || "");
    if (!/^\d{4}-\d{4}$/.test(expected)) return null;
    args.push("--expect-past-windows", expected);
  }
  args.push("-f", "json", "--", token);
  return args;
}

function cyclerTookCaptureCommitRows(body) {
  return cyclerTookCaptureFindRows(body);
}

function cyclerTookCaptureCommitReceipt(body, identity, answer, optionWindow) {
  const rows = cyclerTookCaptureCommitRows(body);
  const row = rows.find((item) => item.task_complete && item.took && cyclerTookCaptureReportMatches(item, identity));
  if (!row || row.task_complete.action !== "already_done") return null;
  const took = row.took;
  if (String(took.answer) !== String(answer)) return null;
  if (String(answer) === "0") {
    if (took.outcome !== "skipped" || took.disposition !== "consumed" || took.row) return null;
  } else {
    if (took.outcome !== "recorded" || took.disposition !== "moved" || !took.row || typeof took.row.window !== "string") return null;
    if (took.row.window !== String(optionWindow || "")) return null;
    if (typeof took.row.name !== "string" || !took.row.name.trim()) return null;
  }
  return { row, took };
}

function cyclerTookCaptureErrorDetails(result) {
  const body = result && result.body && typeof result.body === "object" ? result.body : {};
  const rows = cyclerTookCaptureFindRows(body);
  const error = rows.map((row) => row.error).find((value) => value && typeof value === "object") || {};
  return {
    code: String(error.code || body.code || result && result.code || ""),
    message: cyclerTookCaptureErrorMessage(body, result && result.stderr, result && result.message || "Bob could not record the selected Took window."),
  };
}

function cyclerTookCaptureIsDayChangedAbort(result, dayPath) {
  const detail = cyclerTookCaptureErrorDetails(result);
  if (detail.code === "pomodoro_past_windows_changed" || /timed? out/i.test(detail.message)) return false;
  const message = String(detail.message || "");
  if (!message.includes("note changed on disk after planning")) return false;
  const wanted = String(dayPath || "").replace(/\\/g, "/").replace(/^\//, "");
  return Boolean(wanted && message.replace(/\\/g, "/").includes(wanted));
}

function cyclerTookCaptureReceiptKey(vaultPath, day, identity) {
  const normalized = cyclerTookCaptureIdentity(identity);
  if (!normalized || !vaultPath || !day) return "";
  return `${String(vaultPath)}\u0000${String(day)}\u0000${normalized.path}#${normalized.blockId}`;
}

function cyclerTookCaptureDisplayWindow(window) {
  const raw = String(window || "");
  const match = raw.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/) || raw.match(/^(\d{2})(\d{2})-(\d{2})(\d{2})$/);
  return match ? `${match[1]}:${match[2]}–${match[3]}:${match[4]}` : raw;
}

function cyclerTookCaptureGuardWindow(window) {
  const raw = String(window || "").trim();
  if (/^\d{4}-\d{4}$/.test(raw)) return raw;
  const match = raw.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  return match ? `${match[1]}${match[2]}-${match[3]}${match[4]}` : "";
}

function cyclerTookCaptureFindTaskLine(text, blockId) {
  const lines = splitTextByLineEndings(String(text || ""));
  const hits = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (lineContainsStandaloneBlockId(lines[index].text, blockId)) hits.push(index);
  }
  return hits.length === 1 ? { lines, index: hits[0], line: lines[hits[0]].text } : null;
}

function cyclerTookCaptureRestoreAfterSameNoteReopen(receipt, currentText) {
  const after = cyclerTookCaptureFindTaskLine(receipt.after, receipt.identity.block_id);
  const current = cyclerTookCaptureFindTaskLine(currentText, receipt.identity.block_id);
  const before = cyclerTookCaptureFindTaskLine(receipt.before, receipt.identity.block_id);
  if (!after || !current || !before || after.lines.length !== current.lines.length) return null;
  const closed = tookLookupTask(receipt.after, receipt.identity.block_id);
  const reopened = tookLookupTask(currentText, receipt.identity.block_id);
  const closedType = closed && tookStatusType(closed.status.symbol, receipt.settings);
  const openType = reopened && tookStatusType(reopened.status.symbol, receipt.settings);
  if (closedType !== "done" || !tookCompletionIsToday(closed.line, receipt.day) || !tookIsOpenType(openType)) return null;
  for (let index = 0; index < after.lines.length; index += 1) {
    if (index === after.index && index === current.index) continue;
    if (after.lines[index].text !== current.lines[index].text || after.lines[index].ending !== current.lines[index].ending) return null;
  }
  const restored = before.lines.map((part) => ({ ...part }));
  restored[before.index] = { ...restored[before.index], text: current.line };
  return restored.map((part) => part.text + part.ending).join("");
}

class TaskStatusCyclerTookCaptureSettleMixin {
  async runTookCaptureCommit(executable, identity, answer, optionWindow, vaultPath, injected = {}) {
    const args = cyclerTookCaptureCommitArgs(identity, answer, optionWindow);
    if (!args) return { ok: false, code: "bad-commit-args", message: "Bob did not receive a valid Took answer and window." };
    let execFile = typeof injected.bobExecFile === "function" ? injected.bobExecFile : null;
    if (!execFile) {
      const childProcess = cyclerTookCaptureOptionalNodeModule("child_process");
      execFile = childProcess && typeof childProcess.execFile === "function" ? childProcess.execFile : null;
    }
    if (!execFile) return { ok: false, code: "desktop-only", message: "Spawning bob needs the desktop app." };
    let env = {};
    try {
      env = { ...((typeof process !== "undefined" && process.env) || {}) };
    } catch (_error) {}
    env.NO_COLOR = "1";
    if (vaultPath) env.BOB_DIR = vaultPath;
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      try {
        execFile(executable, args, {
          env,
          timeout: CYCLER_TOOK_COMMIT_TIMEOUT_MS,
          maxBuffer: CYCLER_TOOK_COMMIT_MAX_BUFFER,
          encoding: "utf8",
          windowsHide: true,
        }, (error, stdout, stderr) => {
          let body = null;
          try { body = JSON.parse(String(stdout || "")); } catch (_error) {}
          finish({
            ok: !error && Boolean(body && body.ok === true),
            code: error ? String(error.code || "process-error") : body ? "" : "bad-json",
            processError: error || null,
            body,
            stdout: String(stdout || ""),
            stderr: String(stderr || ""),
          });
        });
      } catch (error) {
        finish({ ok: false, code: "spawn-error", message: String(error && error.message || error), stderr: "" });
      }
    });
  }

  async tookCaptureReadFile(path) {
    const vault = this.app && this.app.vault;
    try {
      const file = vault && typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(path)
        : null;
      if (!file || !vault) return null;
      const read = typeof vault.read === "function" ? vault.read : vault.cachedRead;
      if (typeof read !== "function") return null;
      const text = await read.call(vault, file);
      return typeof text === "string" ? text : null;
    } catch (_error) {
      return null;
    }
  }

  async prepareTookCaptureSettle(input, snapshot, injected, allowSave) {
    const taskPath = String(input.taskPath || (input.identity && input.identity.path) || "");
    const dayPath = String(input.dayPath || snapshot.path || "");
    const state = cyclerTookCaptureViews(this.app, { ...input, taskPath, snapshot: { ...snapshot, path: dayPath } }, injected);
    if (!state.ok) return { ok: false, reason: state.reason };
    const paths = new Map([
      [cyclerTookCaptureNormalizePath(taskPath), taskPath],
      [cyclerTookCaptureNormalizePath(dayPath), dayPath],
    ]);
    const texts = new Map();
    for (const [key, path] of paths) {
      if (!key || !path) return { ok: false, reason: "notes_unverifiable" };
      const disk = await this.tookCaptureReadFile(path);
      if (typeof disk !== "string") return { ok: false, reason: "notes_unverifiable" };
      const entries = state.byPath.get(key) || [];
      if (entries.length && entries.some((entry) => entry.text !== disk)) {
        if (!allowSave || entries.some((entry) => !entry.view || typeof entry.view.save !== "function")) {
          return { ok: false, reason: "unsafe_to_save" };
        }
        const seen = new Set();
        try {
          for (const entry of entries) {
            if (seen.has(entry.view)) continue;
            seen.add(entry.view);
            await entry.view.save();
          }
        } catch (_error) {
          return { ok: false, reason: "save_failed" };
        }
      }
      const verified = await this.tookCaptureReadFile(path);
      if (typeof verified !== "string") return { ok: false, reason: "notes_unverifiable" };
      const live = state.byPath.get(key) || [];
      if (live.some((entry) => entry.editor.getValue() !== verified)) return { ok: false, reason: "save_unverified" };
      texts.set(key, { path, text: verified, entries: live });
    }
    return {
      ok: true,
      taskText: texts.get(cyclerTookCaptureNormalizePath(taskPath)).text,
      dayText: texts.get(cyclerTookCaptureNormalizePath(dayPath)).text,
      files: texts,
      taskPath,
      dayPath,
    };
  }

  async refreshUnchangedTookViews(entries, before, after) {
    for (const entry of entries || []) {
      try {
        if (entry.editor.getValue() !== before) continue;
        if (typeof entry.editor.setValue === "function") entry.editor.setValue(after);
      } catch (_error) {
        // A view that changed or disappeared is left alone.
      }
    }
  }

  async writeTookCaptureFileGuarded(path, expected, next) {
    const vault = this.app && this.app.vault;
    const file = vault && typeof vault.getAbstractFileByPath === "function"
      ? vault.getAbstractFileByPath(path)
      : null;
    if (!vault || !file) return { ok: false, reason: "file-unavailable" };
    try {
      if (typeof vault.process === "function") {
        let applied = false;
        await vault.process(file, (current) => {
          if (String(current) !== expected) return current;
          applied = true;
          return next;
        });
        if (!applied) return { ok: false, reason: "preimage-changed" };
      } else {
        if (await this.tookCaptureReadFile(path) !== expected || typeof vault.modify !== "function") {
          return { ok: false, reason: "preimage-changed" };
        }
        await vault.modify(file, next);
      }
    } catch (_error) {
      return { ok: false, reason: "write-failed" };
    }
    if (await this.tookCaptureReadFile(path) !== next) return { ok: false, reason: "write-unverified" };
    return { ok: true };
  }

  async strikeTookTaskInPlace(input, prepared, injected) {
    const identity = cyclerTookCaptureIdentity(input.identity);
    if (!identity) return { ok: false, reason: "bad-identity" };
    const path = prepared.taskPath;
    const text = await this.tookCaptureReadFile(path);
    if (typeof text !== "string") return { ok: false, reason: "notes_unverifiable" };
    const entries = prepared.files.get(cyclerTookCaptureNormalizePath(path)).entries;
    if (entries.some((entry) => entry.editor.getValue() !== text)) return { ok: false, reason: "task_changed" };
    const task = tookLookupTask(text, identity.blockId);
    if (!task || !tookContainsTag(task.line, "#task") || isRecurringTaskLine(task.line)) return { ok: false, reason: "identity_changed" };
    const taskType = tookStatusType(task.status.symbol, input.settings || {});
    if (taskType === "done" && tookCompletionIsToday(task.line, input.day)) return { ok: true, changed: false };
    if (!tookIsOpenType(taskType)) return { ok: false, reason: "identity_changed" };
    const api = this.tookCaptureApi();
    const snapshot = readTookTodaySnapshot(api);
    const dayText = await this.tookCaptureReadFile(prepared.dayPath);
    if (!snapshot || snapshot.day !== input.day || snapshot.path !== prepared.dayPath || typeof dayText !== "string") {
      return { ok: false, reason: "stale-day" };
    }
    const eligible = checkTookEligibility({
      snapshot: { path: prepared.dayPath, day: input.day, text: dayText },
      taskText: text,
      settings: input.settings || {},
      identity: {
        path: String(input.identity.path || input.identity.note_path || path),
        block_id: identity.blockId,
      },
      taskPath: path,
      mode: "open",
      today: input.day,
      resolver: input.resolver,
    });
    if (!eligible || eligible.ok !== true) return { ok: false, reason: "identity_changed" };
    const pieces = splitTextByLineEndings(text);
    const rewritten = rewriteTaskLineAsDone(task.line, input.day, {
      closeMinute: input.closeMinute,
      placeInstant: input.placeInstant,
    });
    if (!rewritten || rewritten === task.line) return { ok: false, reason: "rewrite_refused" };
    pieces[task.lineIndex] = { ...pieces[task.lineIndex], text: rewritten };
    const next = pieces.map((part) => part.text + part.ending).join("");
    const written = await this.writeTookCaptureFileGuarded(path, text, next);
    if (!written.ok) return written;
    await this.refreshUnchangedTookViews(entries, text, next);
    return { ok: true, changed: true };
  }

  async settleTookCaptureAfterClose(input = {}, injected = {}) {
    const fail = (message, code, keptDone = null) => ({
      status: "failed",
      error: { code: String(code || "took-settle-failed"), message: String(message || "Bob could not record the selected Took window.") },
      ...(typeof input.manual === "string" && input.manual ? { manual: input.manual } : {}),
      ...(keptDone ? { taskKeptDone: keptDone } : {}),
    });
    if (!input || input.status && input.status !== "accepted") return { status: "bypass", reason: "answer_not_accepted" };
    const identity = cyclerTookCaptureIdentity(input.identity);
    const answer = String(input.answer === undefined ? "" : input.answer).trim();
    if (!identity || !answer) return fail("The selected Took identity or answer is invalid.", "bad-identity");
    const guardWindow = answer === "0" ? "" : cyclerTookCaptureGuardWindow(input.optionWindow || input.window);
    if (answer !== "0" && !guardWindow) return fail("Bob did not provide a reusable guard window for the selected answer.", "missing-window");
    const api = this.tookCaptureApi();
    const snapshot = input.snapshot || readTookTodaySnapshot(api, input.now);
    const day = String(input.day || snapshot && snapshot.day || "");
    const dayPath = String(input.dayPath || snapshot && snapshot.path || "");
    if (!api || !snapshot || snapshot.day !== day || snapshot.path !== dayPath) return fail("Today changed before Took could be recorded.", "stale-day");
    const current = readTookTodaySnapshot(api);
    if (!current || current.day !== day || current.path !== dayPath) return fail("Today changed before Took could be recorded.", "stale-day");
    const vaultPath = String(input.vaultPath || cyclerVaultBasePath(this.app) || "");
    const executable = input.executable && typeof input.executable === "object" ? input.executable : {};
    if (!vaultPath || !executable.path || !executable.identity || injected.bobExecFile === null) {
      return fail("The pinned bob executable is unavailable.", "bob-unavailable");
    }
    const currentExecutable = await cyclerTookCaptureExecutableInfo(injected);
    if (!currentExecutable || currentExecutable.path !== executable.path || currentExecutable.identity !== executable.identity) {
      return fail("bob changed after the Took preview. Reopen the task to try again.", "bob-replaced");
    }
    const key = cyclerTookCaptureReceiptKey(vaultPath, day, identity);
    if (!key) return fail("The Took receipt identity is invalid.", "bad-identity");
    this._tookCaptureReceipts = this._tookCaptureReceipts instanceof Map ? this._tookCaptureReceipts : new Map();
    if (this._tookCaptureReceipts.has(key)) return fail("This task already has a pending Took take-back receipt.", "duplicate-receipt");

    let prepared = null;
    let result = null;
    let receipt = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      prepared = await this.prepareTookCaptureSettle(input, { ...current, path: dayPath, day, text: current.text }, injected, attempt === 0);
      if (!prepared.ok) {
        result = { ok: false, code: prepared.reason, message: `The task and daily note could not be saved safely (${prepared.reason}).` };
        break;
      }
      const eligibility = checkTookEligibility({
        snapshot: { path: dayPath, day, text: prepared.dayText },
        taskText: prepared.taskText,
        settings: input.settings || {},
        identity: {
          path: String(input.identity.path || input.identity.note_path || prepared.taskPath),
          block_id: identity.blockId,
        },
        taskPath: prepared.taskPath,
        mode: "already_done_today",
        today: day,
        resolver: input.resolver,
      });
      if (!eligibility || eligibility.ok !== true) {
        result = { ok: false, code: eligibility && eligibility.reason || "not-done-today", message: "Bob could not confirm that the selected task is Done today." };
        break;
      }
      const now = readTookTodaySnapshot(api);
      if (!now || now.day !== day || now.path !== dayPath) {
        result = { ok: false, code: "stale-day", message: "Today changed before Took could be recorded." };
        break;
      }
      result = await this.runTookCaptureCommit(executable.path, identity, answer, guardWindow, vaultPath, injected);
      receipt = result.ok ? cyclerTookCaptureCommitReceipt(result.body, identity, answer, guardWindow) : null;
      if (receipt) break;
      if (attempt === 0 && cyclerTookCaptureIsDayChangedAbort(result, dayPath)) continue;
      break;
    }

    if (!receipt) {
      const detail = cyclerTookCaptureErrorDetails(result);
      const kept = await this.strikeTookTaskInPlace({ ...input, identity: { ...(input.identity || {}), block_id: identity.blockId }, day, settings: input.settings || {} }, prepared || { taskPath: input.taskPath, files: new Map() }, injected).catch(() => ({ ok: false, reason: "fallback-failed" }));
      return fail(detail.message, detail.code, kept ? { changed: kept.changed === true, ...(kept.reason ? { reason: kept.reason } : {}) } : null);
    }

    const dayFile = prepared.files.get(cyclerTookCaptureNormalizePath(dayPath));
    const after = await this.tookCaptureReadFile(dayPath);
    if (typeof after !== "string" || after === prepared.dayText) {
      const kept = await this.strikeTookTaskInPlace({ ...input, identity: { ...(input.identity || {}), block_id: identity.blockId }, day, settings: input.settings || {} }, prepared, injected).catch(() => ({ ok: false }));
      return fail("Bob reported success but the daily ledger did not change.", "write-unverified", kept && kept.ok ? { changed: kept.changed === true } : null);
    }
    const latest = readTookTodaySnapshot(api);
    if (!latest || latest.day !== day || latest.path !== dayPath) {
      const kept = await this.strikeTookTaskInPlace({ ...input, identity: { ...(input.identity || {}), block_id: identity.blockId }, day, settings: input.settings || {} }, prepared, injected).catch(() => ({ ok: false }));
      return fail("Today changed while Bob was recording the selected window.", "stale-day", kept && kept.ok ? { changed: kept.changed === true } : null);
    }
    const newReceipt = {
      key,
      vaultPath,
      day,
      dayPath,
      taskPath: prepared.taskPath,
      identity: { path: identity.path, block_id: identity.blockId },
      before: prepared.dayText,
      after,
      answer,
      window: cyclerTookCaptureDisplayWindow(input.window || input.optionWindow || ""),
      name: receipt.took.row && receipt.took.row.name || "",
      optionWindow: guardWindow,
      settings: input.settings || {},
    };
    this._tookCaptureReceipts.set(key, newReceipt);
    await this.refreshUnchangedTookViews(dayFile && dayFile.entries, prepared.dayText, after);
    const gapOffer = result.body && result.body.gap_note && result.body.gap_note.offer;
    return {
      status: answer === "0" ? "consumed" : "recorded",
      answer,
      window: answer === "0" ? null : newReceipt.window,
      receipt: { day, dayPath, identity: newReceipt.identity },
      ...(gapOffer ? { gap_note: { offer: gapOffer } } : {}),
    };
  }

  async takeBackTookCaptureOnReopen(input = {}, injected = {}) {
    const api = this.tookCaptureApi();
    const snapshot = input.snapshot || readTookTodaySnapshot(api, input.now);
    const today = String(input.today || snapshot && snapshot.day || "");
    const vaultPath = String(input.vaultPath || cyclerVaultBasePath(this.app) || "");
    this._tookCaptureReceipts = this._tookCaptureReceipts instanceof Map ? this._tookCaptureReceipts : new Map();
    if (today) {
      for (const [key, receipt] of this._tookCaptureReceipts) {
        if (receipt.day < today) this._tookCaptureReceipts.delete(key);
      }
    }
    const identity = cyclerTookCaptureIdentity(input.identity);
    const key = cyclerTookCaptureReceiptKey(vaultPath, today, identity);
    if (!key) return { status: "none" };
    const receipt = this._tookCaptureReceipts.get(key);
    if (!receipt) return { status: "none" };
    // A reopen gets exactly one take-back attempt. A mismatch remains recorded
    // and cannot be reconsidered after a later edit or another gesture.
    this._tookCaptureReceipts.delete(key);
    const stays = (reason) => ({
      status: "kept-recorded",
      reason,
      message: receipt.answer === "0"
        ? "The consumed task link stays consumed (edited since)."
        : `${receipt.name || "Pomodoro"} ${receipt.window} stays recorded (edited since).`,
    });
    if (!api || !snapshot || snapshot.day !== receipt.day || snapshot.path !== receipt.dayPath || receipt.vaultPath !== vaultPath) return stays("day-changed");

    const views = cyclerTookCaptureViews(this.app, {
      taskPath: receipt.dayPath,
      snapshot: { ...snapshot, path: receipt.dayPath },
    }, injected);
    if (!views.ok) return stays(views.reason);
    const pathKey = cyclerTookCaptureNormalizePath(receipt.dayPath);
    const entries = views.byPath.get(pathKey) || [];
    const currentText = await this.tookCaptureReadFile(receipt.dayPath);
    if (typeof currentText !== "string") return stays("edited-since");
    const sameNote = cyclerTookCaptureNormalizePath(receipt.taskPath) === pathKey;
    const liveTexts = entries.map((entry) => {
      try { return String(entry.editor.getValue()); } catch (_error) { return null; }
    });
    const divergent = entries.some((entry, index) => entry.text !== currentText || liveTexts[index] !== currentText);
    if (divergent) {
      // The active daily note can also hold the task. Its Ctrl+Enter reopen
      // is an expected one-line edit that may still be unsaved. Preserve that
      // live reopen while removing only the untouched Took ledger change.
      const liveText = liveTexts[0];
      if (
        !sameNote || currentText !== receipt.after || liveTexts.some((text) => text !== liveText)
      ) return stays("edited-since");
      const sameNoteRestore = cyclerTookCaptureRestoreAfterSameNoteReopen(receipt, liveText);
      if (typeof sameNoteRestore !== "string") return stays("edited-since");
      const latest = readTookTodaySnapshot(api);
      if (!latest || latest.day !== receipt.day || latest.path !== receipt.dayPath) return stays("day-changed");
      if (await this.tookCaptureReadFile(receipt.dayPath) !== currentText ||
        entries.some((entry, index) => entry.editor.getValue() !== liveTexts[index])) return stays("edited-since");
      const writtenSameNote = await this.writeTookCaptureFileGuarded(receipt.dayPath, currentText, sameNoteRestore);
      if (!writtenSameNote.ok) return stays(writtenSameNote.reason || "write-failed");
      for (let index = 0; index < entries.length; index += 1) {
        try {
          if (entries[index].editor.getValue() === liveTexts[index] && typeof entries[index].editor.setValue === "function") {
            entries[index].editor.setValue(sameNoteRestore);
          }
        } catch (_error) {}
      }
      return {
        status: "restored",
        answer: receipt.answer,
        window: receipt.answer === "0" ? null : receipt.window,
        message: receipt.answer === "0" ? "The consumed task link was restored." : `Removed ${receipt.name || "Pomodoro"} ${receipt.window} from today's ledger.`,
      };
    }
    let restored = null;
    if (currentText === receipt.after) restored = receipt.before;
    else if (sameNote) {
      restored = cyclerTookCaptureRestoreAfterSameNoteReopen(receipt, currentText);
    }
    if (typeof restored !== "string") return stays("edited-since");
    const latest = readTookTodaySnapshot(api);
    if (!latest || latest.day !== receipt.day || latest.path !== receipt.dayPath) return stays("day-changed");
    if (await this.tookCaptureReadFile(receipt.dayPath) !== currentText) return stays("edited-since");
    if (entries.some((entry) => entry.editor.getValue() !== currentText)) return stays("edited-since");
    const written = await this.writeTookCaptureFileGuarded(receipt.dayPath, currentText, restored);
    if (!written.ok) return stays(written.reason || "write-failed");
    await this.refreshUnchangedTookViews(entries, currentText, restored);
    return {
      status: "restored",
      answer: receipt.answer,
      window: receipt.answer === "0" ? null : receipt.window,
      message: receipt.answer === "0" ? "The consumed task link was restored." : `Removed ${receipt.name || "Pomodoro"} ${receipt.window} from today's ledger.`,
    };
  }
}
