// Pure model, config gate, eligibility, preview CLI runner, and tag commit
// planner for Task Card Delegate (bob-navigation-hotkeys). Kept separate from
// Obsidian modal/DOM state so every rule runs under plain Node unit tests.

const TASK_CARD_DELEGATE_CONFIG_SECTION = "agent_card";
const TASK_CARD_DELEGATE_CONFIG_KEY = "delegate";
const TASK_CARD_DELEGATE_PREVIEW_TIMEOUT_MS = 15000;
const TASK_CARD_DELEGATE_PREVIEW_MAX_BUFFER = 1024 * 1024;
const TASK_CARD_DELEGATE_SASE_CANDIDATES = Object.freeze([
  ".local/bin/sase",
  ".cargo/bin/sase",
  "/opt/homebrew/bin/sase",
  "/usr/local/bin/sase",
]);

const TASK_CARD_DELEGATE_MODE_SPECS = Object.freeze([
  Object.freeze({
    mode: "direct",
    shortcut: "1",
    label: "Do",
    tagName: "agent",
    tag: "#agent",
    macro: "",
    description: "Arm the task and keep its recipe",
  }),
  Object.freeze({
    mode: "plan",
    shortcut: "2",
    label: "Plan",
    tagName: "agent",
    tag: "#agent",
    macro: "#plan",
    description: "Plan steps before coding",
  }),
  Object.freeze({
    mode: "research",
    shortcut: "3",
    label: "Research",
    tagName: "agent",
    tag: "#agent",
    macro: "#research_swarm",
    description: "Investigate and write a report",
  }),
]);

// Read shared Bob config `agent_card.delegate` via the shared-config snapshot
// twin. Defaults false so existing Task Card layout/shortcuts are unchanged
// unless explicitly enabled. Never throws.
function taskCardDelegateEnabled(options = {}) {
  try {
    const opts = options && typeof options === "object" ? options : {};
    const fsModule =
      opts.fsModule === undefined
        ? requireOptionalNodeModule("fs")
        : opts.fsModule;
    if (!fsModule) {
      return false;
    }
    const parser = opts.parseYaml === undefined ? parseYaml : opts.parseYaml;
    if (
      typeof parser !== "function" ||
      typeof sharedConfigBooleanViaSnapshot !== "function"
    ) {
      return false;
    }
    const configPath =
      opts.configPath ||
      (typeof sharedConfigPath === "function" ? sharedConfigPath(opts) : "");
    const result = sharedConfigBooleanViaSnapshot(
      {
        configPath,
        env: opts.env,
        osModule: opts.osModule,
        fsModule,
        parseYaml: parser,
      },
      (parsed) =>
        parsed &&
        parsed[TASK_CARD_DELEGATE_CONFIG_SECTION] &&
        parsed[TASK_CARD_DELEGATE_CONFIG_SECTION][TASK_CARD_DELEGATE_CONFIG_KEY],
      false,
    );
    return Boolean(result && result.handled && result.value === true);
  } catch (_error) {
    return false;
  }
}

function taskCardDelegateHasAgentLink(line) {
  const raw = String(line || "");
  if (!raw) {
    return false;
  }
  if (typeof stripAgentLinks === "function") {
    return stripAgentLinks(raw) !== raw;
  }
  return /\[\[agents\//i.test(raw);
}

function taskCardDelegateCurrentTag(line) {
  const raw = String(line || "");
  if (!raw || typeof taskLineTagsRead !== "function") {
    return "";
  }
  const catalog =
    typeof taskLineTagsBuiltinCatalog === "function"
      ? taskLineTagsBuiltinCatalog()
      : { entries: [] };
  const read = taskLineTagsRead(raw, catalog);
  const agentNames = new Set(["agent", "agent_plan", "agent_research"]);
  for (const entry of (read && read.present) || []) {
    const name = String((entry && entry.name) || "").toLowerCase();
    if (agentNames.has(name)) {
      return `#${name}`;
    }
  }
  return "";
}

function taskCardDelegateAvailability(session) {
  if (!session || !session.valid) {
    return Object.freeze({
      available: false,
      unavailableReason:
        (session && session.error) || "Task context is unavailable",
      detail: "",
      target: null,
    });
  }
  if (
    session.type !== "single" ||
    !Array.isArray(session.targets) ||
    session.targets.length !== 1
  ) {
    return Object.freeze({
      available: false,
      unavailableReason:
        "Delegate edits one open task — open the card on a single task",
      detail: "",
      target: null,
    });
  }
  const target = session.targets[0];
  const rawLine = String((target && target.rawLine) || "");
  if (!rawLine || !isObsidianTaskLine(rawLine)) {
    return Object.freeze({
      available: false,
      unavailableReason: "Delegate needs a task",
      detail: "",
      target: null,
    });
  }
  const status = getObsidianTaskCheckboxStatus(rawLine);
  if (!OPEN_OBSIDIAN_TASK_STATUSES.has(status)) {
    return Object.freeze({
      available: false,
      unavailableReason: "Delegate needs an open task",
      detail: "",
      target: null,
    });
  }
  if (taskCardDelegateHasAgentLink(rawLine)) {
    return Object.freeze({
      available: false,
      unavailableReason: "Task already has a bound agent",
      detail: "",
      target: null,
    });
  }
  const currentTag = taskCardDelegateCurrentTag(rawLine);
  return Object.freeze({
    available: true,
    unavailableReason: null,
    detail: currentTag || "Run with agent",
    target,
  });
}

function taskCardDelegateTargetFromSession(session, fallback = {}) {
  const availability = taskCardDelegateAvailability(session);
  if (!availability.available || !availability.target) {
    return Object.freeze({
      ok: false,
      reason: availability.unavailableReason || "Delegate is unavailable",
      target: null,
    });
  }
  const source = availability.target;
  const rawLine = String(source.rawLine || fallback.lineText || "");
  const rawPath = String(source.path || fallback.filePath || "").trim();
  const path =
    typeof normalizeVaultRelativePath === "function"
      ? normalizeVaultRelativePath(rawPath)
      : rawPath;
  const line = Number.isInteger(source.line)
    ? source.line
    : Number.isInteger(fallback.cursorLine)
      ? fallback.cursorLine
      : 0;
  const blockId =
    typeof getTrailingBlockId === "function" ? getTrailingBlockId(rawLine) : null;
  if (!path) {
    return Object.freeze({
      ok: false,
      reason: "Could not resolve note path for delegate preview",
      target: null,
    });
  }
  return Object.freeze({
    ok: true,
    reason: null,
    target: Object.freeze({
      path,
      line,
      rawLine,
      blockId: blockId || null,
      currentTag: taskCardDelegateCurrentTag(rawLine),
    }),
  });
}

function taskCardDelegatePreviewArgs(target) {
  const info = target && typeof target === "object" ? target : {};
  const path = String(info.path || "").trim();
  if (!path) {
    return null;
  }
  const blockId = info.blockId
    ? String(info.blockId).trim()
    : typeof getTrailingBlockId === "function" && info.rawLine
      ? getTrailingBlockId(info.rawLine)
      : "";
  if (blockId) {
    return ["bob", "preview", "--task", `${path}#^${blockId}`, "-f", "json"];
  }
  const lineNumber = Number.isInteger(info.line) && info.line >= 0 ? info.line + 1 : 1;
  return ["bob", "preview", "--note", path, "--line", String(lineNumber), "-f", "json"];
}

function taskCardDelegateSafeProject(project) {
  const value = String(project || "").trim().slice(0, 80);
  if (!value) {
    return "";
  }
  if (/^gh_[A-Za-z0-9_.-]+$/i.test(value) || /^gh:/i.test(value)) {
    return "";
  }
  return value;
}

function taskCardDelegateIsMobile(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  if (typeof opts.isMobile === "boolean") {
    return opts.isMobile;
  }
  try {
    return Boolean(
      typeof globalThis !== "undefined" &&
        globalThis.Platform &&
        globalThis.Platform.isMobile === true,
    );
  } catch (_error) {
    return false;
  }
}

function taskCardDelegateFindSaseExecutable(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  if (typeof opts.saseBin === "string" && opts.saseBin.trim()) {
    return opts.saseBin.trim();
  }
  try {
    const fsModule =
      opts.fsModule === undefined
        ? requireOptionalNodeModule("fs")
        : opts.fsModule;
    const pathModule =
      opts.pathModule === undefined
        ? requireOptionalNodeModule("path")
        : opts.pathModule;
    const osModule =
      opts.osModule === undefined
        ? requireOptionalNodeModule("os")
        : opts.osModule;
    const env =
      opts.env !== undefined
        ? opts.env
        : typeof process !== "undefined" && process && process.env
          ? process.env
          : {};
    if (!fsModule || typeof fsModule.statSync !== "function" || !pathModule) {
      return null;
    }
    const platform =
      opts.platform ||
      (typeof process !== "undefined" && process.platform ? process.platform : "");
    const names =
      platform === "win32" ? ["sase.exe", "sase.cmd", "sase"] : ["sase"];
    const delimiter = pathModule.delimiter || (platform === "win32" ? ";" : ":");
    const candidates = [];
    for (const dir of String((env && env.PATH) || "").split(delimiter)) {
      if (!dir) continue;
      for (const name of names) {
        candidates.push(pathModule.join(dir, name));
      }
    }
    let home = typeof opts.home === "string" ? opts.home : "";
    if (!home) {
      try {
        home =
          osModule && typeof osModule.homedir === "function"
            ? String(osModule.homedir() || "")
            : "";
      } catch (_homeError) {
        home = "";
      }
    }
    if (!home && env && typeof env.HOME === "string") {
      home = env.HOME;
    }
    for (const entry of TASK_CARD_DELEGATE_SASE_CANDIDATES) {
      if (entry.startsWith("/")) {
        candidates.push(entry);
      } else if (home) {
        candidates.push(pathModule.join(home, entry));
      }
    }
    const xOk = fsModule.constants && fsModule.constants.X_OK;
    for (const candidate of candidates) {
      if (typeof pathModule.isAbsolute === "function" && !pathModule.isAbsolute(candidate)) {
        continue;
      }
      try {
        const stat = fsModule.statSync(candidate);
        if (!stat || (typeof stat.isFile === "function" && !stat.isFile())) {
          continue;
        }
        if (
          platform !== "win32" &&
          typeof fsModule.accessSync === "function" &&
          xOk !== undefined
        ) {
          fsModule.accessSync(candidate, xOk);
        }
        return typeof fsModule.realpathSync === "function"
          ? fsModule.realpathSync(candidate)
          : candidate;
      } catch (_statError) {
        // Probe next candidate.
      }
    }
  } catch (_error) {
    return null;
  }
  return null;
}

function taskCardDelegateSpawnEnv(options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const baseEnv =
    opts.env !== undefined
      ? opts.env
      : typeof process !== "undefined" && process && process.env
        ? process.env
        : {};
  const env = { ...(baseEnv || {}) };
  if (typeof env.DATE === "string" && (env.DATE.trim() === "date" || env.DATE.trim() === "gdate")) {
    delete env.DATE;
  }
  env.NO_COLOR = "1";
  const vaultBasePath = String(opts.vaultBasePath || "").trim();
  if (vaultBasePath) {
    env.BOB_DIR = vaultBasePath;
  }
  return env;
}

function parseTaskCardDelegatePreviewResponse(rawOutput, fallbackError = null, currentTag = "") {
  let payload = null;
  if (typeof rawOutput === "string") {
    const trimmed = rawOutput.trim();
    if (trimmed) {
      try {
        payload = JSON.parse(trimmed);
      } catch (_parseError) {
        payload = null;
      }
    }
  } else if (rawOutput && typeof rawOutput === "object") {
    payload = rawOutput;
  }

  if (!payload || typeof payload !== "object" || payload.schema_version !== 1) {
    return Object.freeze({
      ok: false,
      code: (fallbackError && fallbackError.code) || "preview_unavailable",
      message:
        (fallbackError && fallbackError.message) ||
        "Could not preview delegate destination.",
      project: "",
      rawKeyRejected: false,
      routeDetail: "",
      topVisibility: "",
      rows: Object.freeze([]),
    });
  }

  if (payload.ok !== true || !payload.modes || typeof payload.modes !== "object") {
    const err = payload.error && typeof payload.error === "object" ? payload.error : {};
    return Object.freeze({
      ok: false,
      code: String(err.code || (fallbackError && fallbackError.code) || "preview_unavailable"),
      message: String(
        err.message ||
          (fallbackError && fallbackError.message) ||
          "Could not preview delegate destination.",
      ),
      project: "",
      rawKeyRejected: false,
      routeDetail: "",
      topVisibility: "",
      rows: Object.freeze([]),
    });
  }

  const route = payload.route && typeof payload.route === "object" ? payload.route : null;
  const rawProject = route ? route.project : "";
  const project = taskCardDelegateSafeProject(rawProject);
  const rawKeyRejected = Boolean(rawProject && !project);
  const via = route && typeof route.via === "string" ? route.via.trim() : "";
  const note = route && typeof route.note === "string" ? route.note.trim() : "";
  const routeDetail = via && note ? `via ${via} from ${note}` : note || via || "";
  const topVisibility = String(payload.visibility || "").trim().toLowerCase();

  const block = payload.sase_block;
  const recipeMode = block?.present && TASK_CARD_DELEGATE_MODE_SPECS.some((spec) => spec.mode === block.mode)
    ? block.mode : "";
  const rows = TASK_CARD_DELEGATE_MODE_SPECS.map((spec) => {
    // Do keeps the authored recipe, so its actual store and permission
    // checks come from the derived decision, not a hypothetical plain task.
    const decision = spec.mode === "direct" && block?.present && payload.modes.direct?.allowed
      ? recipeMode : spec.mode;
    const rawMode =
      payload.modes &&
      Object.prototype.hasOwnProperty.call(payload.modes, decision) &&
      payload.modes[decision] &&
      typeof payload.modes[decision] === "object"
        ? payload.modes[decision]
        : null;
    const rawVisibility = rawMode
      ? String(rawMode.visibility || topVisibility || "").trim().toLowerCase()
      : "";
    const visibilityKnown =
      rawVisibility === "private" || rawVisibility === "public";
    const refusalObj =
      rawMode && rawMode.refusal && typeof rawMode.refusal === "object"
        ? rawMode.refusal
        : null;
    let refusalCode = refusalObj && refusalObj.code ? String(refusalObj.code) : "";
    let refusalMessage =
      refusalObj && refusalObj.message ? String(refusalObj.message) : "";
    if (!rawMode) {
      refusalCode = "mode_unavailable";
      refusalMessage = "Mode unavailable in preview";
    } else if (!project) {
      refusalCode = refusalCode || (rawKeyRejected ? "project_label_unavailable" : "no_route");
      refusalMessage =
        refusalMessage ||
        (rawKeyRejected ? "Project display label unavailable" : "Task does not route to a project");
    } else if (!visibilityKnown) {
      refusalCode = refusalCode || "visibility_unknown";
      refusalMessage = refusalMessage || "Store visibility unknown";
    }
    const allowed = Boolean(
      rawMode &&
        rawMode.allowed === true &&
        project &&
        visibilityKnown &&
        !refusalObj,
    );
    const size =
      rawMode && typeof rawMode.size === "string" ? rawMode.size.trim().toLowerCase() : "";
    return Object.freeze({
      key: spec.mode,
      mode: spec.mode,
      shortcut: spec.shortcut,
      label: spec.label,
      tagName: spec.tagName,
      tag: spec.tag,
      macro: spec.macro,
      size,
      visibility: visibilityKnown ? rawVisibility : rawVisibility || "",
      allowed,
      refusalCode,
      refusalMessage,
      description: spec.description,
      isCurrentTag: taskCardDelegateCurrentMode(currentTag, recipeMode) === spec.mode,
    });
  });

  return Object.freeze({
    ok: true,
    code: "",
    message: "",
    project,
    rawKeyRejected,
    routeDetail,
    topVisibility,
    recipeMode,
    rows: Object.freeze(rows),
  });
}

function taskCardDelegateCurrentMode(tag, recipeMode = "") {
  if (tag === "#agent_plan") return "plan";
  if (tag === "#agent_research") return "research";
  return tag === "#agent" ? recipeMode || "direct" : "";
}

function taskCardDelegateLoadingRows(currentTag = "", disabledReason = "Checking destination…") {
  return Object.freeze(
    TASK_CARD_DELEGATE_MODE_SPECS.map((spec) =>
      Object.freeze({
        key: spec.mode,
        mode: spec.mode,
        shortcut: spec.shortcut,
        label: spec.label,
        tagName: spec.tagName,
        tag: spec.tag,
        macro: spec.macro,
        size: "",
        visibility: "",
        allowed: false,
        refusalCode: "pending",
        refusalMessage: disabledReason,
        description: spec.description,
        isCurrentTag: taskCardDelegateCurrentMode(currentTag) === spec.mode,
      }),
    ),
  );
}

function buildTaskCardDelegateLoadingState(target) {
  const currentTag = (target && target.currentTag) || "";
  return Object.freeze({
    status: "loading",
    target: target || null,
    currentTag,
    errorCode: "",
    errorMessage: "",
    project: "",
    rawKeyRejected: false,
    routeDetail: "",
    topVisibility: "",
    rows: taskCardDelegateLoadingRows(currentTag, "Checking destination…"),
  });
}

function buildTaskCardDelegateErrorState(target, errorCode, errorMessage) {
  const currentTag = (target && target.currentTag) || "";
  const message =
    String(errorMessage || "").trim() || "Could not preview delegate destination.";
  return Object.freeze({
    status: "error",
    target: target || null,
    currentTag,
    errorCode: String(errorCode || "preview_unavailable"),
    errorMessage: message,
    project: "",
    rawKeyRejected: false,
    routeDetail: "",
    topVisibility: "",
    rows: taskCardDelegateLoadingRows(currentTag, message),
  });
}

function buildTaskCardDelegateReadyState(target, parsed) {
  const currentTag = (target && target.currentTag) || "";
  if (!parsed || parsed.ok !== true) {
    return buildTaskCardDelegateErrorState(
      target,
      parsed && parsed.code,
      parsed && parsed.message,
    );
  }
  return Object.freeze({
    status: "ready",
    target: target || null,
    currentTag,
    errorCode: "",
    errorMessage: "",
    project: parsed.project,
    rawKeyRejected: parsed.rawKeyRejected === true,
    routeDetail: parsed.routeDetail || "",
    topVisibility: parsed.topVisibility || "",
    recipeMode: parsed.recipeMode,
    rows: parsed.rows,
  });
}

function taskCardDelegateBanner(state, highlightedMode = "") {
  if (!state || state.status === "loading") {
    return Object.freeze({
      text: "Checking destination…",
      detail: "",
      tone: "loading",
      known: false,
    });
  }
  if (state.status === "error") {
    return Object.freeze({
      text: "Delegate preview unavailable",
      detail: state.errorMessage || "Could not preview delegate destination.",
      tone: "error",
      known: false,
    });
  }
  const rows = Array.isArray(state.rows) ? state.rows : [];
  const active =
    rows.find((row) => row.mode === highlightedMode) ||
    rows.find((row) => row.allowed) ||
    rows[0] ||
    null;
  if (!state.project) {
    return Object.freeze({
      text: state.rawKeyRejected ? "Destination unavailable" : "No route",
      detail:
        (active && active.refusalMessage) ||
        "Task does not route to a project",
      tone: "refused",
      known: false,
    });
  }
  const visibility = (active && active.visibility) || state.topVisibility || "";
  if (visibility === "private") {
    return Object.freeze({
      text: `→ ${state.project} 🔒 · Private stores`,
      detail: state.routeDetail || "",
      tone: "private",
      known: true,
    });
  }
  if (visibility === "public") {
    return Object.freeze({
      text: `→ ${state.project} 🌐 · Public bead store`,
      detail: state.routeDetail || "",
      tone: "public",
      known: true,
    });
  }
  return Object.freeze({
    text: `→ ${state.project} ? · Visibility unknown`,
    detail: "Confirm disabled until store visibility is known",
    tone: "unknown",
    known: false,
  });
}

function taskCardDelegateFilterRows(rows, query) {
  const list = Array.isArray(rows) ? rows : [];
  const q = String(query == null ? "" : query).trim().toLowerCase();
  if (!q) {
    return list;
  }
  return list.filter((row) => {
    if (!row) return false;
    const haystack = [row.shortcut, row.label, row.tag, row.macro, row.mode, row.description]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

function taskCardDelegateMergeAgentReport(baseReport) {
  const base =
    baseReport && typeof baseReport === "object" && Array.isArray(baseReport.tags)
      ? baseReport.tags.map((entry) => ({ ...entry }))
      : [];
  const seen = new Set(base.map((entry) => String((entry && entry.name) || "").toLowerCase()));
  const builtin =
    typeof taskCardTagsBuiltinReport === "function"
      ? taskCardTagsBuiltinReport()
      : { tags: [] };
  for (const entry of (builtin && builtin.tags) || []) {
    const key = String((entry && entry.name) || "").toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    base.push({ ...entry });
  }
  return {
    ...(baseReport && typeof baseReport === "object" ? baseReport : {}),
    tags: base,
  };
}

// Retired agent request spellings arming must clean up. They are foreign to
// the four-entry catalog, so the group add below would leave them on the
// line beside `#agent` (a mixed request the bridge refuses). Strip their
// unprotected occurrences first; code spans, links, and inline fields stay
// intact because only `foreign` occurrences are removed.
const TASK_CARD_DELEGATE_LEGACY_AGENT_TAG_NAMES = Object.freeze([
  "agent_plan",
  "agent_research",
]);

function taskCardDelegateIsLegacyAgentTagName(name) {
  const key = String(name == null ? "" : name).toLowerCase();
  return TASK_CARD_DELEGATE_LEGACY_AGENT_TAG_NAMES.some(
    (candidate) => candidate === key,
  );
}

function taskCardDelegateStripLegacyAgentTags(line, catalog) {
  const text = String(line == null ? "" : line);
  if (
    !text ||
    typeof taskLineTagsRead !== "function" ||
    typeof taskTagsRemoveSpan !== "function"
  ) {
    return text;
  }
  let read = null;
  try {
    read = taskLineTagsRead(text, catalog);
  } catch (_error) {
    return text;
  }
  const doomed = ((read && read.foreign) || []).filter(
    (entry) =>
      entry &&
      entry.span &&
      taskCardDelegateIsLegacyAgentTagName(entry.name),
  );
  let next = text;
  for (let index = doomed.length - 1; index >= 0; index -= 1) {
    try {
      next = taskTagsRemoveSpan(next, doomed[index].span);
    } catch (_error) {
      return text;
    }
  }
  return next;
}

function taskCardDelegatePlanTagEdit({ report, target, mode, review = {}, effectiveClock } = {}) {
  const spec = TASK_CARD_DELEGATE_MODE_SPECS.find((item) => item.mode === mode);
  if (!spec) {
    return Object.freeze({
      ok: false,
      alreadyPresent: false,
      reason: "Unknown delegate mode",
      model: null,
      plan: Object.freeze([]),
    });
  }
  if (!target || typeof buildTaskCardTagsStageModel !== "function") {
    return Object.freeze({
      ok: false,
      alreadyPresent: false,
      reason: "Task tag writer is unavailable",
      model: null,
      plan: Object.freeze([]),
    });
  }
  const mergedReport = taskCardDelegateMergeAgentReport(report);
  const baseModel = buildTaskCardTagsStageModel({
    report: mergedReport,
    targets: [target],
    review,
    effectiveClock,
  });
  if (!baseModel || baseModel.available !== true) {
    return Object.freeze({
      ok: false,
      alreadyPresent: false,
      reason:
        (baseModel && baseModel.unavailableReason) || "Delegate is unavailable",
      model: baseModel || null,
      plan: Object.freeze([]),
    });
  }
  const row = (baseModel.rows || []).find(
    (candidate) => String(candidate.name || "").toLowerCase() === spec.tagName,
  );
  if (!row || row.state === "disabled") {
    return Object.freeze({
      ok: false,
      alreadyPresent: false,
      reason:
        (row && row.disabledReason) || `Cannot apply ${spec.tag} to this task`,
      model: baseModel,
      plan: Object.freeze([]),
    });
  }
  // An idempotent group add arms #agent; the strip above already removed
  // retired spellings so the add cannot leave a mixed request behind.
  // A toggle would either disarm the task or leave that conflict intact.
  const catalog = typeof taskLineTagsBuiltinCatalog === "function"
    ? taskLineTagsBuiltinCatalog()
    : { entries: [] };
  const stripped = taskCardDelegateStripLegacyAgentTags(target.rawLine, catalog);
  const result = taskLineTagsApply(stripped, catalog, [
    { add: spec.tagName },
  ]);
  const unchanged = result.ok && result.line === target.rawLine;
  return Object.freeze({
    ok: result.ok,
    alreadyPresent: unchanged,
    reason: result.message || null,
    model: baseModel,
    plan: Object.freeze(!result.ok || unchanged ? [] : [{
      path: target.path, line: target.line, before: target.rawLine, after: result.line,
    }]),
  });
}

function runTaskCardDelegatePreview(target, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  if (taskCardDelegateIsMobile(opts)) {
    return Promise.resolve(
      buildTaskCardDelegateErrorState(
        target,
        "desktop_required",
        "Delegate preview requires the desktop app.",
      ),
    );
  }
  const args = taskCardDelegatePreviewArgs(target);
  if (!args) {
    return Promise.resolve(
      buildTaskCardDelegateErrorState(
        target,
        "invalid_target",
        "Could not resolve task for delegate preview.",
      ),
    );
  }
  let execFile = opts.execFile;
  if (execFile === undefined) {
    try {
      const childProcess = requireOptionalNodeModule("child_process");
      execFile =
        childProcess && typeof childProcess.execFile === "function"
          ? childProcess.execFile
          : null;
    } catch (_error) {
      execFile = null;
    }
  }
  if (typeof execFile !== "function") {
    return Promise.resolve(
      buildTaskCardDelegateErrorState(
        target,
        "desktop_required",
        "Delegate preview requires the desktop app.",
      ),
    );
  }
  const command =
    taskCardDelegateFindSaseExecutable(opts) ||
    (typeof opts.saseBin === "string" && opts.saseBin.trim()) ||
    "sase";
  const env = taskCardDelegateSpawnEnv(opts);
  const timeout =
    Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0
      ? opts.timeoutMs
      : TASK_CARD_DELEGATE_PREVIEW_TIMEOUT_MS;
  const maxBuffer =
    Number.isFinite(opts.maxBuffer) && opts.maxBuffer > 0
      ? opts.maxBuffer
      : TASK_CARD_DELEGATE_PREVIEW_MAX_BUFFER;
  const cwd = String(opts.vaultBasePath || "").trim() || undefined;
  const currentTag = (target && target.currentTag) || "";

  return new Promise((resolve) => {
    let settled = false;
    const finish = (state) => {
      if (settled) return;
      settled = true;
      resolve(state);
    };
    try {
      execFile(
        command,
        args,
        { env, cwd, timeout, maxBuffer },
        (error, stdout, stderr) => {
          const text = typeof stdout === "string" ? stdout : String(stdout || "");
          let fallbackError = null;
          if (error) {
            if (error.killed || error.signal === "SIGTERM" || error.code === "ETIMEDOUT") {
              fallbackError = {
                code: "preview_timeout",
                message: "Timed out checking delegate destination.",
              };
            } else if (error.code === "ENOENT") {
              fallbackError = {
                code: "sase_not_found",
                message: "Desktop `sase` CLI was not found.",
              };
            } else {
              const errText = typeof stderr === "string" ? stderr.trim() : "";
              fallbackError = {
                code: "preview_unavailable",
                message: errText || "Could not preview delegate destination.",
              };
            }
          }
          const parsed = parseTaskCardDelegatePreviewResponse(
            text,
            fallbackError,
            currentTag,
          );
          finish(buildTaskCardDelegateReadyState(target, parsed));
        },
      );
    } catch (_spawnError) {
      finish(
        buildTaskCardDelegateErrorState(
          target,
          "preview_unavailable",
          "Could not start delegate preview.",
        ),
      );
    }
  });
}
