// Capability-checked bridge from a selected planned task to the ledger-tools
// Took card. This fragment only asks and validates; task settlement owns writes.
const CYCLER_TOOK_CAPTURE_TIMEOUT_MS = 12000;
const CYCLER_TOOK_CAPTURE_MAX_BUFFER = 2 * 1024 * 1024;
const CYCLER_TOOK_TIMER_SLOT_LABEL = "checking today's times";

function cyclerTookCaptureOptionalNodeModule(name) {
  try {
    return typeof require === "function" ? require(name) : null;
  } catch (_error) {
    return null;
  }
}

function cyclerTookCaptureNormalizePath(value) {
  let path = String(value || "").replace(/\\/g, "/");
  if (path.startsWith("/")) return "";
  while (path.startsWith("./")) path = path.slice(2);
  path = path.replace(/\.md$/i, "");
  const parts = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") return "";
    parts.push(part);
  }
  return parts.join("/");
}

function cyclerTookCaptureIdentity(identity) {
  const source = identity && typeof identity === "object" ? identity : {};
  const path = cyclerTookCaptureNormalizePath(source.path || source.note_path);
  const blockId = String(source.block_id || source.blockId || "").replace(/^\^/, "");
  if (!path || path.startsWith("/") || !/^[A-Za-z0-9-]+$/.test(blockId)) return null;
  if (path.split("/").some((part) => part === ".." || part === ".")) return null;
  return { path, blockId };
}

function cyclerTookCaptureNeedsQuote(note) {
  return !note || /[\s":\[\]|`\\]/u.test(note);
}

function cyclerTookCaptureToken(identity) {
  const normalized = cyclerTookCaptureIdentity(identity);
  if (!normalized) return null;
  const note = normalized.path;
  const locator = cyclerTookCaptureNeedsQuote(note)
    ? `"${note.replace(/(["\\])/g, "\\$1")}"`
    : note;
  return `!${locator}:${normalized.blockId}`;
}

function cyclerTookCaptureFindRows(body) {
  const root = body && typeof body === "object" ? body : {};
  const rows = [root];
  if (Array.isArray(root.captures)) rows.push(...root.captures);
  return rows.filter((row) => row && typeof row === "object");
}

function cyclerTookCapturePastRecord(body) {
  for (const row of cyclerTookCaptureFindRows(body)) {
    if (row.past_record && typeof row.past_record === "object") {
      return { row, past: row.past_record };
    }
  }
  return null;
}

function cyclerTookCaptureRecordMatches(past, identity) {
  const task = past && past.task && typeof past.task === "object" ? past.task : {};
  const wanted = cyclerTookCaptureIdentity(identity);
  const got = cyclerTookCaptureIdentity({ path: task.path, block_id: task.block_id });
  return Boolean(wanted && got && wanted.path === got.path && wanted.blockId === got.blockId);
}

function cyclerTookCaptureReportMatches(row, identity) {
  const complete = row && row.task_complete && typeof row.task_complete === "object"
    ? row.task_complete
    : null;
  if (!complete) return false;
  const wanted = cyclerTookCaptureIdentity(identity);
  const got = cyclerTookCaptureIdentity({ path: complete.note_path, block_id: complete.block_id });
  return Boolean(wanted && got && wanted.path === got.path && wanted.blockId === got.blockId);
}

// Bob's proof of where a `0` would put the link. Older Bobs send none.
function cyclerTookCaptureZeroGuard(past) {
  const guard = past && past.zero && typeof past.zero === "object" ? past.zero.guard : null;
  return typeof guard === "string" ? guard.trim() : "";
}

function cyclerTookCaptureZeroGuardArgs(answer, zeroGuard) {
  return String(answer) === "0" && zeroGuard ? ["--expect-took-zero", String(zeroGuard)] : [];
}

function cyclerTookCaptureArgs(identity, answer, zeroGuard) {
  const token = cyclerTookCaptureToken(identity);
  if (!token) return null;
  const args = ["capture", "--dry-run"];
  if (answer !== undefined && answer !== null) {
    args.push("-T", String(answer), ...cyclerTookCaptureZeroGuardArgs(answer, zeroGuard));
  }
  args.push("-f", "json", "--", token);
  return args;
}

function cyclerTookCaptureErrorMessage(body, stderr, fallback) {
  const rows = cyclerTookCaptureFindRows(body);
  for (const row of rows) {
    const candidates = [row.error, row.task_complete && row.task_complete.error];
    for (const error of candidates) {
      if (error && typeof error.message === "string" && error.message.trim()) {
        return error.message.trim();
      }
    }
    if (typeof row.message === "string" && row.message.trim()) return row.message.trim();
    const issues = Array.isArray(row.errors) ? row.errors : [];
    const issue = issues.find((entry) => entry && typeof entry.message === "string");
    if (issue) return issue.message;
  }
  const detail = String(stderr || "").split(/\r?\n/).find((line) => line.trim());
  return detail ? detail.trim() : fallback;
}

function cyclerTookCaptureViews(app, input, injected = {}) {
  const workspace = app && app.workspace;
  const candidates = [];
  const add = (view) => {
    if (view && view.file && typeof view.file.path === "string" && !cyclerEditorIsHidden(view)) candidates.push(view);
  };
  if (Array.isArray(injected.views)) injected.views.forEach(add);
  add(input && input.view);
  if (input && input.editor && input.originPath && input.view?.editor !== input.editor) {
    add({ file: { path: input.originPath }, editor: input.editor, save: input.saveView });
  }
  if (workspace && typeof workspace.getActiveViewOfType === "function") {
    try { add(workspace.getActiveViewOfType(MarkdownView)); } catch (_error) { return { ok: false, reason: "views_unreadable" }; }
  }
  if (workspace && typeof workspace.getLeavesOfType === "function") {
    try {
      for (const leaf of workspace.getLeavesOfType("markdown") || []) add(leaf && leaf.view);
    } catch (_error) {
      return { ok: false, reason: "views_unreadable" };
    }
  } else if (!Array.isArray(injected.views) && !(input && input.view)) {
    return { ok: false, reason: "views_unverifiable" };
  }

  const wanted = new Set(
    [input && input.taskPath, input && input.snapshot && input.snapshot.path]
      .map(cyclerTookCaptureNormalizePath)
      .filter(Boolean),
  );
  const byPath = new Map();
  for (const view of candidates) {
    const key = cyclerTookCaptureNormalizePath(view.file.path);
    if (!wanted.has(key)) continue;
    const editor = view.editor;
    if (!editor || typeof editor.getValue !== "function") return { ok: false, reason: "view_unreadable" };
    let text;
    try { text = editor.getValue(); } catch (_error) { return { ok: false, reason: "view_unreadable" }; }
    if (typeof text !== "string") return { ok: false, reason: "view_unreadable" };
    const entries = byPath.get(key) || [];
    entries.push({ view, editor, text });
    byPath.set(key, entries);
  }
  for (const entries of byPath.values()) {
    if (entries.some((entry) => entry.text !== entries[0].text)) {
      return { ok: false, reason: "divergent_views" };
    }
  }
  return { ok: true, byPath };
}

function cyclerTookLedgerApi(app) {
  const plugins = app?.plugins;
  const holder = plugins?.plugins?.["bob-ledger-tools"] || plugins?.getPlugin?.("bob-ledger-tools");
  return holder?.api;
}

function cyclerTookCaptureEnv(injected) {
  return injected.env ?? (typeof process !== "undefined" && process.env || {});
}

function cyclerTookCaptureChildEnv(vaultPath, injected) {
  let env = {};
  try {
    env = { ...cyclerTookCaptureEnv(injected) };
  } catch (_error) {}
  // A bare date command means the live clock. Preserve explicit clock overrides.
  if (typeof env.DATE === "string" && ["date", "gdate"].includes(env.DATE.trim())) delete env.DATE;
  if (vaultPath) env.BOB_DIR = vaultPath;
  env.NO_COLOR = "1";
  return env;
}

function* cyclerTookCaptureCandidates(injected, app, path) {
  try {
    const configured = cyclerTookLedgerApi(app)?.stats?.bobPath?.();
    if (configured?.source === "config" && typeof configured.path === "string") {
      yield configured.path.trim();
    }
  } catch (_error) {
    // The optional stats API may be unavailable even when the Took card works.
  }
  const env = cyclerTookCaptureEnv(injected);
  const names = process.platform === "win32" ? ["bob.exe", "bob.cmd", "bob"] : ["bob"];
  for (const dir of String(env.PATH || "").split(path.delimiter)) {
    if (dir) for (const name of names) yield path.join(dir, name);
  }

  // GUI Obsidian on macOS may have only the system directories on PATH.
  let home = injected.home;
  if (home === undefined) {
    try { home = cyclerTookCaptureOptionalNodeModule("os")?.homedir?.(); } catch (_error) {}
    home ||= env.HOME;
  }
  if (home) {
    yield path.join(home, ".cargo", "bin", "bob");
    yield path.join(home, ".local", "bin", "bob");
  }
  yield "/opt/homebrew/bin/bob";
  yield "/usr/local/bin/bob";
}

function cyclerTookCaptureExecutableInfo(injected = {}, app = null) {
  try {
    if (typeof injected.resolveBobExecutable === "function") {
      const resolved = injected.resolveBobExecutable();
      if (resolved && typeof resolved.then === "function") return resolved;
      if (resolved && typeof resolved.path === "string" && resolved.path) {
        return {
          path: resolved.path,
          identity: String(resolved.identity || resolved.path),
        };
      }
      return null;
    }
    const fs = cyclerTookCaptureOptionalNodeModule("fs");
    const path = cyclerTookCaptureOptionalNodeModule("path");
    if (!fs || !path || typeof fs.statSync !== "function") return null;
    for (const candidate of cyclerTookCaptureCandidates(injected, app, path)) {
      if (!path.isAbsolute(candidate)) continue;
      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile()) continue;
        if (process.platform !== "win32" && typeof fs.accessSync === "function") {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        const real = typeof fs.realpathSync === "function" ? fs.realpathSync(candidate) : candidate;
        const actual = fs.statSync(real);
        return {
          path: real,
          identity: [real, actual.dev, actual.ino, actual.size, actual.mtimeMs, actual.ctimeMs].join("|"),
        };
      } catch (_error) {
        // Try the next candidate when this one is missing or inaccessible.
      }
    }
  } catch (_error) {
    return null;
  }
  return null;
}

class TaskStatusCyclerTookCaptureMixin {
  tookCaptureApi() {
    try {
      const took = cyclerTookLedgerApi(this.app)?.took;
      return took && took.version === 1 && typeof took.snapshot === "function" && typeof took.open === "function"
        ? took
        : null;
    } catch (_error) {
      return null;
    }
  }

  // Remember what this executable has shown it can do. `timers` means it
  // returned an offer with `zero`, so it also knows the running-timer rule.
  rememberTookCaptureOffer(executable, offer) {
    const known = this._tookCaptureCapability;
    const timers = Boolean(known && known.identity === executable.identity && known.timers) ||
      Boolean(offer && offer.zero && typeof offer.zero === "object");
    this._tookCaptureCapability = { identity: executable.identity, supported: true, timers };
  }

  async runTookCaptureProcess(executable, identity, answer, vaultPath, injected = {}, zeroGuard = "") {
    const args = cyclerTookCaptureArgs(identity, answer, zeroGuard);
    if (!args) return { ok: false, code: "bad-identity", message: "The selected task identity is invalid." };
    let execFile = typeof injected.bobExecFile === "function" ? injected.bobExecFile : null;
    if (!execFile) {
      const childProcess = cyclerTookCaptureOptionalNodeModule("child_process");
      execFile = childProcess && typeof childProcess.execFile === "function" ? childProcess.execFile : null;
    }
    if (!execFile) return { ok: false, code: "desktop-only", message: "Spawning bob needs the desktop app." };
    const env = cyclerTookCaptureChildEnv(vaultPath, injected);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        resolve(result);
      };
      try {
        execFile(
          executable,
          args,
          {
            env,
            timeout: CYCLER_TOOK_CAPTURE_TIMEOUT_MS,
            maxBuffer: CYCLER_TOOK_CAPTURE_MAX_BUFFER,
            encoding: "utf8",
            windowsHide: true,
          },
          (error, stdout, stderr) => {
            if (error && error.code === "ENOENT") {
              finish({ ok: false, code: "bob-not-found", message: "bob was not found on PATH.", stderr: "" });
              return;
            }
            if (error && error.killed) {
              finish({ ok: false, code: "timeout", message: "bob capture timed out.", stderr: String(stderr || "") });
              return;
            }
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
          },
        );
      } catch (error) {
        finish({ ok: false, code: "spawn-error", message: String(error && error.message || error), stderr: "" });
      }
    });
  }

  async openTookCaptureBeforeClose(input = {}, injected = {}) {
    const bypass = (reason) => ({ status: "bypass", reason });
    const cancelled = (reason) => ({ status: "cancelled", reason });
    let mobile = injected.mobile;
    if (mobile === undefined) {
      try { mobile = Boolean(this.app && this.app.isMobile) || Boolean(typeof Platform !== "undefined" && Platform && Platform.isMobile); }
      catch (_error) { mobile = Boolean(this.app && this.app.isMobile); }
    }
    if (mobile) return bypass("mobile");

    const api = this.tookCaptureApi();
    if (!api) return bypass("plugin-unavailable");
    const snapshot = input.snapshot || readTookTodaySnapshot(api, input.now);
    if (!snapshot || typeof snapshot.path !== "string" || typeof snapshot.day !== "string" || typeof snapshot.text !== "string") {
      return bypass("today-unavailable");
    }
    const originDay = getDailyNoteDateFromPath(input.originPath);
    if (originDay && originDay !== snapshot.day) return bypass("other-day");
    const identity = cyclerTookCaptureIdentity(input.identity);
    const taskPath = String(input.taskPath || (input.identity && input.identity.path) || "");
    if (!identity || !taskPath) return bypass("bad-identity");

    const viewState = cyclerTookCaptureViews(this.app, { ...input, snapshot }, injected);
    if (!viewState.ok) return bypass(viewState.reason);
    const taskKey = cyclerTookCaptureNormalizePath(taskPath);
    const dayKey = cyclerTookCaptureNormalizePath(snapshot.path);
    const taskViews = viewState.byPath.get(taskKey) || [];
    const dayViews = viewState.byPath.get(dayKey) || [];
    let taskText = taskViews.length ? taskViews[0].text : null;
    let dayText = dayViews.length ? dayViews[0].text : snapshot.text;
    const vault = this.app && this.app.vault;
    const cachedDisk = async (path) => {
      try {
        const file = vault && typeof vault.getAbstractFileByPath === "function"
          ? vault.getAbstractFileByPath(path)
          : null;
        if (!file || !vault || typeof vault.cachedRead !== "function") return null;
        const text = await vault.cachedRead(file);
        return typeof text === "string" ? text : null;
      } catch (_error) {
        return null;
      }
    };
    const taskDisk = await cachedDisk(taskPath);
    const dayDisk = await cachedDisk(snapshot.path);
    if (taskText === null) taskText = taskDisk;
    if (dayText === null) dayText = dayDisk;
    if (typeof taskText !== "string" || typeof dayText !== "string") return bypass("notes_unverifiable");
    for (const entries of [taskViews, dayViews]) {
      if (!entries.length) continue;
      const pathDisk = entries === taskViews ? taskDisk : dayDisk;
      if (pathDisk === null) return bypass("notes_unverifiable");
      if (entries[0].text !== pathDisk && entries.some((entry) => !entry.view || typeof entry.view.save !== "function")) {
        return bypass("unsafe_to_save");
      }
    }

    const daySnapshot = { path: snapshot.path, day: snapshot.day, text: dayText };
    const eligibilityIdentity = {
      path: String(input.identity.path || input.identity.note_path || taskPath),
      block_id: String(input.identity.block_id || input.identity.blockId || "").replace(/^\^/, ""),
    };
    const eligibilityInput = {
      snapshot: daySnapshot,
      taskText,
      settings: input.settings || {},
      identity: eligibilityIdentity,
      taskPath,
      mode: input.mode || "open",
      today: snapshot.day,
      resolver: input.resolver,
    };
    let eligibility;
    try {
      eligibility = (typeof injected.checkEligibility === "function" ? injected.checkEligibility : checkTookEligibility)(eligibilityInput);
    } catch (_error) {
      return bypass("eligibility_unavailable");
    }
    if (!eligibility || eligibility.ok !== true) return bypass(eligibility && eligibility.reason || "ineligible");

    const executable = await cyclerTookCaptureExecutableInfo(injected, this.app);
    if (!executable || !executable.path || !executable.identity) return bypass("bob_unavailable");
    const vaultPath = String(input.vaultPath || cyclerVaultBasePath(this.app) || "");
    if (!vaultPath) return bypass("vault_unavailable");
    if (injected.bobExecFile === null) return bypass("desktop-only");

    const sequence = (this._tookCaptureSequence || 0) + 1;
    this._tookCaptureSequence = sequence;
    let originPath = String(input.originPath || (input.view && input.view.file && input.view.file.path) || "");
    let originEditor = input.editor || (input.view && input.view.editor) || null;
    try {
      const workspace = this.app && this.app.workspace;
      if (!originPath && workspace && typeof workspace.getActiveFile === "function") {
        const activeFile = workspace.getActiveFile();
        originPath = activeFile && activeFile.path || "";
      }
      if (!originEditor && workspace && typeof workspace.getActiveViewOfType === "function") {
        const activeView = workspace.getActiveViewOfType(MarkdownView);
        originEditor = activeView && activeView.editor || null;
      }
    } catch (_error) {
      originPath = "";
      originEditor = null;
    }
    let originCursor = null;
    try {
      if (originEditor && typeof originEditor.getCursor === "function") {
        const cursor = originEditor.getCursor();
        if (cursor && Number.isInteger(cursor.line) && Number.isInteger(cursor.ch)) {
          originCursor = { line: cursor.line, ch: cursor.ch };
        }
      }
    } catch (_error) {
      return bypass("selection_unverifiable");
    }
    const stillCurrent = async () => {
      try {
        if (this._tookCaptureSequence !== sequence) return false;
        if (typeof input.isCurrent === "function" && !(await input.isCurrent())) return false;
        if (typeof injected.isCurrent === "function" && !(await injected.isCurrent(input))) return false;
        const workspace = this.app && this.app.workspace;
        if (originPath && workspace && typeof workspace.getActiveFile === "function") {
          const activeFile = workspace.getActiveFile();
          if (activeFile && cyclerTookCaptureNormalizePath(activeFile.path) !== cyclerTookCaptureNormalizePath(originPath)) return false;
        }
        if (originCursor && originEditor) {
          const cursor = originEditor.getCursor();
          if (!cursor || cursor.line !== originCursor.line || cursor.ch !== originCursor.ch) return false;
          const line = typeof originEditor.getLine === "function" ? originEditor.getLine(cursor.line) : "";
          if (input.selectedLink) {
            const selected = getTaskBlockLinkTargetFromLine(line, originPath, cursor.line, cursor.ch);
            if (!selected || selected.activeLine !== input.selectedLink.activeLine ||
              selected.activeLineText !== input.selectedLink.activeLineText ||
              selected.startIndex !== input.selectedLink.startIndex || selected.blockId !== identity.blockId) return false;
          } else if (!lineContainsStandaloneBlockId(line, identity.blockId)) return false;
        }
        const currentVault = String(cyclerVaultBasePath(this.app) || input.vaultPath || "");
        if (currentVault !== vaultPath) return false;
        const currentSnapshot = readTookTodaySnapshot(api);
        if (!currentSnapshot || currentSnapshot.path !== snapshot.path || currentSnapshot.day !== snapshot.day) return false;
        const currentExecutable = await cyclerTookCaptureExecutableInfo(injected, this.app);
        return Boolean(currentExecutable && currentExecutable.path === executable.path && currentExecutable.identity === executable.identity);
      } catch (_error) {
        return false;
      }
    };

    const previous = this._tookCaptureCapability;
    if (previous && previous.identity !== executable.identity) this._tookCaptureCapability = null;
    const capability = this._tookCaptureCapability && this._tookCaptureCapability.identity === executable.identity
      ? this._tookCaptureCapability.supported
      : null;
    if (capability === false) return bypass("unsupported-bob");

    // An older Bob refuses every close while a timer is open, so the card may
    // open ahead of the offer only once this Bob has shown the newer rule.
    const timerOpen = tookDayHasOpenTimer(dayText, dayDisk, snapshot.text);
    const openEarly = capability === true && (!timerOpen || this._tookCaptureCapability.timers === true);
    const getProbe = () => this.runTookCaptureProcess(executable.path, identity, null, vaultPath, injected);
    let probePromise;
    if (openEarly) {
      probePromise = getProbe();
    } else {
      const first = await getProbe();
      const found = first.body ? cyclerTookCapturePastRecord(first.body) : null;
      if (found && found.past.supported === true) {
        this.rememberTookCaptureOffer(executable, null);
      } else if (found && found.past.supported === false && first.ok && !first.processError) {
        this._tookCaptureCapability = { identity: executable.identity, supported: false };
      }
      if (!found || found.past.supported !== true || found.past.eligible !== true || !cyclerTookCaptureRecordMatches(found.past, identity) || !first.ok) {
        // The wait for Bob is new on a timer day. Close only what is still selected.
        if (timerOpen && !(await stillCurrent())) return cancelled("stale_before_open");
        return bypass(found && found.past.eligible === false ? "bob_ineligible" : "unsupported_or_inconclusive");
      }
      this.rememberTookCaptureOffer(executable, found.past);
      probePromise = Promise.resolve(first);
    }

    if (!(await stillCurrent())) return cancelled("stale_before_open");
    const validateResults = new Map();
    let offerLoaded = false;
    const awaitEligibleOffer = async () => {
      const result = await probePromise;
      const found = result && result.body ? cyclerTookCapturePastRecord(result.body) : null;
      if (!result || !result.ok || !found || found.past.supported !== true || found.past.eligible !== true || !cyclerTookCaptureRecordMatches(found.past, identity)) {
        return { ok: false, result, found };
      }
      return { ok: true, result, found };
    };
    const offerForCard = probePromise.then(async (result) => {
      const found = result && result.body ? cyclerTookCapturePastRecord(result.body) : null;
      if (!result || !result.ok || !found || found.past.supported !== true || found.past.eligible !== true || !cyclerTookCaptureRecordMatches(found.past, identity)) {
        throw new Error("Bob did not return an eligible Took offer.");
      }
      offerLoaded = true;
      this.rememberTookCaptureOffer(executable, found.past);
      return result.body;
    });
    const validateRaw = async (answer) => {
      const offer = await awaitEligibleOffer();
      if (!offer.ok) return { ok: false, message: "Bob could not confirm an eligible Took offer." };
      if (!(await stillCurrent())) return { ok: false, message: "The task or day changed; reopen the Took card." };
      const zeroGuard = String(answer) === "0" ? cyclerTookCaptureZeroGuard(offer.found.past) : "";
      const checked = await this.runTookCaptureProcess(executable.path, identity, answer, vaultPath, injected, zeroGuard);
      const row = checked.body && cyclerTookCaptureFindRows(checked.body).find((item) => item.took || item.task_complete);
      const took = row && row.took;
      const matching = row && cyclerTookCaptureReportMatches(row, identity);
      if (!checked.ok || !took || !matching || String(took.answer) !== String(answer) || (String(answer) !== "0" && !(took.row && typeof took.row.window === "string" && took.row.window))) {
        return {
          ok: false,
          code: cyclerTookCaptureErrorDetails(checked).code,
          message: cyclerTookCaptureErrorMessage(checked.body, checked.stderr, "Bob could not record that Took answer."),
        };
      }
      const option = cyclerTookCaptureFindOption(offer.found.past, answer);
      const validation = {
        answer: String(answer),
        window: String(answer) === "0" ? null : took.row.window,
        optionWindow: option && typeof option.window === "string" ? option.window : null,
        zeroGuard,
        manual: option && typeof option.manual === "string" ? option.manual : null,
        report: checked.body,
      };
      validateResults.set(String(answer), validation);
      return { ok: true, ...validation };
    };

    const taskLine = tookLogicalLines(taskText)[eligibility.source_line - 1];
    const base = input.provisional || {
      task: {
        title: String(input.title || eligibility.title ||
          cleanDescription(successorBodyAfterStatusBox(taskLine), "#task", identity.blockId) || "Completed task"),
        name: String(eligibility.effective_type || eligibility.name || ""),
        clock: eligibility.clock && eligibility.clock.off_clock ? "off" : "on",
        hue: input.hue || null,
      },
      day: snapshot.day,
      asOf: String(input.asOf || ""),
    };
    const provisional = timerOpen ? { ...base, slotLabel: CYCLER_TOOK_TIMER_SLOT_LABEL } : base;
    let cardPromise;
    try {
      cardPromise = Promise.resolve(api.open({ provisional, offer: offerForCard, validateRaw }));
    } catch (_error) {
      return bypass("card_unavailable");
    }
    let chosen;
    let chosenBeforeOffer = false;
    try {
      chosen = await cardPromise;
      chosenBeforeOffer = !offerLoaded;
    }
    catch (_error) { return cancelled("card_failed"); }
    if (!chosen || chosen.cancel === true || chosen.answer === undefined || chosen.answer === null) return cancelled("user_cancelled");

    const offer = await awaitEligibleOffer();
    if (!offer.ok) return cancelled("offer_ineligible");
    if (!(await stillCurrent())) return cancelled("stale_after_open");
    // A digit typed while the provisional card is waiting names a duration in
    // Bob's default slot, whose answer may be a clock form such as `1~1025+`.
    // It is accepted without another press only when Bob says it is clean.
    // Dirty, missing, or refused choices reopen against the loaded offer so the
    // card can enforce its confirmation guard. A `=` edit already went to Bob
    // word for word, so it keeps its own answer.
    const typed = String(chosen.answer);
    const earlyAnswer = chosenBeforeOffer && /^[1-9]$/.test(typed) && !validateResults.has(typed);
    if (earlyAnswer) {
      const choice = cyclerTookCaptureFindDefaultOption(offer.found.past, Number(typed));
      if (choice && choice.option.verdict === "ok" && choice.option.answer && !(choice.slot.gap && choice.slot.gap.note)) {
        chosen = { ...chosen, answer: String(choice.option.answer) };
      } else {
        try {
          chosen = await api.open({ provisional, offer: offer.result.body, validateRaw });
        } catch (_error) {
          return cancelled("confirmation_card_failed");
        }
        if (!chosen || chosen.cancel === true || chosen.answer === undefined || chosen.answer === null) return cancelled("user_cancelled");
        if (!(await stillCurrent())) return cancelled("stale_after_confirmation");
      }
    }
    const answer = String(chosen.answer).trim();
    if (!answer) return bypass("empty_answer");
    let validation = validateResults.get(answer) || null;
    if (!validation) {
      const checked = await validateRaw(answer);
      if (!checked || checked.ok !== true) {
        // The timer changed after the footer said what `0` would do.
        if (checked && checked.code === "took_zero_changed" && checked.message) {
          try { new Notice(checked.message); } catch (_error) {}
        }
        return cancelled("answer_refused");
      }
      validation = checked;
    }
    if (!(await stillCurrent())) return cancelled("stale_before_handoff");
    return {
      status: "accepted",
      answer,
      window: validation.window,
      optionWindow: validation.optionWindow,
      manual: validation.manual,
      zeroGuard: validation.zeroGuard,
      offer: offer.found.past,
      identity: eligibility.identity || eligibilityIdentity,
      resolver: input.resolver,
      settings: input.settings,
      bulletLine: eligibility.bullet_range[0],
      bulletText: tookLogicalLines(dayText)[eligibility.bullet_range[0]],
      day: snapshot.day,
      dayPath: snapshot.path,
      taskPath,
      executable: { path: executable.path, identity: executable.identity },
      vaultPath,
      report: validation.report,
    };
  }
}

// The choice `n` in the slot Bob selects first.
function cyclerTookCaptureFindDefaultOption(past, n) {
  const slots = past && Array.isArray(past.slots) ? past.slots : [];
  const slot = slots[Number(past && past.default && past.default.slot) || 0];
  const options = slot && Array.isArray(slot.options) ? slot.options : [];
  const option = options.find((candidate) => candidate && Number(candidate.n) === n);
  return option ? { option, slot } : null;
}

function cyclerTookCaptureFindOption(past, answer) {
  const match = cyclerTookCaptureFindOptionDetails(past, answer);
  return match ? match.option : null;
}

function cyclerTookCaptureFindOptionDetails(past, answer) {
  const slots = past && Array.isArray(past.slots) ? past.slots : [];
  for (const slot of slots) {
    const options = slot && Array.isArray(slot.options) ? slot.options : [];
    const found = options.find((option) => option && String(option.answer) === String(answer));
    if (found) return { option: found, slot };
  }
  return null;
}
