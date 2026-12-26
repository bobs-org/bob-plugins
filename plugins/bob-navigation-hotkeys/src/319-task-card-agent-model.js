// The Task Card's Agent row: the config gate, which task it may act on, the
// `#agent` tag edits, and the `sase bob preview` subprocess. Kept apart from
// the modal and its DOM so every rule runs under plain Node unit tests.

const TASK_CARD_AGENT_CONFIG_SECTION = "agent_card";
const TASK_CARD_AGENT_CONFIG_KEY = "delegate";
const TASK_CARD_AGENT_PREVIEW_TIMEOUT_MS = 15000;
const TASK_CARD_AGENT_PREVIEW_MAX_BUFFER = 1024 * 1024;
const TASK_CARD_AGENT_SASE_CANDIDATES = Object.freeze([
  ".local/bin/sase",
  ".cargo/bin/sase",
  "/opt/homebrew/bin/sase",
  "/usr/local/bin/sase",
]);

// The switch keeps its first name, so a config that turned Delegate on turns
// this on. Read shared Bob config `agent_card.delegate` via the shared-config snapshot
// twin. Defaults false so existing Task Card layout/shortcuts are unchanged
// unless explicitly enabled. Never throws.
function taskCardAgentEnabled(options = {}) {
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
        parsed[TASK_CARD_AGENT_CONFIG_SECTION] &&
        parsed[TASK_CARD_AGENT_CONFIG_SECTION][TASK_CARD_AGENT_CONFIG_KEY],
      false,
    );
    return Boolean(result && result.handled && result.value === true);
  } catch (_error) {
    return false;
  }
}

function taskCardAgentHasAgentLink(line) {
  const raw = String(line || "");
  if (!raw) {
    return false;
  }
  if (typeof stripAgentLinks === "function") {
    return stripAgentLinks(raw) !== raw;
  }
  return /\[\[agents\//i.test(raw);
}

function taskCardAgentCurrentTag(line) {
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

function taskCardAgentAvailability(session) {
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
        "Agent works on one open task — open the card on a single task",
      detail: "",
      target: null,
    });
  }
  const target = session.targets[0];
  const rawLine = String((target && target.rawLine) || "");
  if (!rawLine || !isObsidianTaskLine(rawLine)) {
    return Object.freeze({
      available: false,
      unavailableReason: "Agent needs a task",
      detail: "",
      target: null,
    });
  }
  const status = getObsidianTaskCheckboxStatus(rawLine);
  if (!OPEN_OBSIDIAN_TASK_STATUSES.has(status)) {
    return Object.freeze({
      available: false,
      unavailableReason: "Agent needs an open task",
      detail: "",
      target: null,
    });
  }
  if (taskCardAgentHasAgentLink(rawLine)) {
    return Object.freeze({
      available: false,
      unavailableReason: "Task already has a bound agent",
      detail: "",
      target: null,
    });
  }
  return Object.freeze({
    available: true,
    unavailableReason: null,
    detail: "",
    target,
  });
}

function taskCardAgentTargetFromSession(session, fallback = {}) {
  const availability = taskCardAgentAvailability(session);
  if (!availability.available || !availability.target) {
    return Object.freeze({
      ok: false,
      reason: availability.unavailableReason || "Agent is unavailable",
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
      reason: "Could not find the task's note",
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
      currentTag: taskCardAgentCurrentTag(rawLine),
    }),
  });
}

function taskCardAgentPreviewArgs(target) {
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

function taskCardAgentSafeProject(project) {
  const value = String(project || "").trim().slice(0, 80);
  if (!value) {
    return "";
  }
  if (/^gh_[A-Za-z0-9_.-]+$/i.test(value) || /^gh:/i.test(value)) {
    return "";
  }
  return value;
}

function taskCardAgentIsMobile(options = {}) {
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

function taskCardAgentFindSaseExecutable(options = {}) {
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
    for (const entry of TASK_CARD_AGENT_SASE_CANDIDATES) {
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

function taskCardAgentSpawnEnv(options = {}) {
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

const TASK_CARD_AGENT_MODES = Object.freeze(["direct", "plan", "research"]);

function taskCardAgentRefusal(value) {
  if (!value || typeof value !== "object") return null;
  return Object.freeze({
    code: String(value.code || "refused"),
    message: String(value.message || "").trim() || "Dispatch refuses this task",
  });
}

function taskCardAgentVisibility(value) {
  const text = String(value || "").trim().toLowerCase();
  return text === "private" || text === "public" ? text : "";
}

// One `modes` row. A row that is missing or damaged is null, and a null row
// never allows anything.
function taskCardAgentPreviewRow(row) {
  if (!row || typeof row !== "object") return null;
  const { arming } = row;
  return Object.freeze({
    allowed: row.allowed === true && !row.refusal,
    size: typeof row.size === "string" ? row.size.trim().toLowerCase() : "",
    visibility: taskCardAgentVisibility(row.visibility),
    refusal: taskCardAgentRefusal(row.refusal),
    // Older sase-bob versions have no `arming`.
    arming: arming && typeof arming === "object" ? Object.freeze({
      allowed: arming.allowed === true && !arming.refusal,
      refusal: taskCardAgentRefusal(arming.refusal),
    }) : null,
  });
}

// `sase bob preview -f json` as `{ ok: true, project, modes, … }`, or
// `{ ok: false, code, message }`. Text that is not a schema 1 report is
// reported with `fallback`, the reason the process itself failed.
function parseTaskCardAgentPreview(output, fallback = null) {
  const failed = (error) => Object.freeze({
    ok: false,
    code: String((error && error.code) || (fallback && fallback.code) || "preview_unavailable"),
    message: String((error && error.message) || (fallback && fallback.message) || "Could not check this task."),
  });
  let payload = output;
  if (typeof output === "string") {
    try {
      payload = JSON.parse(output);
    } catch (_error) {
      payload = null;
    }
  }
  if (!payload || typeof payload !== "object" || payload.schema_version !== 1) return failed(null);
  if (payload.ok !== true || !payload.modes || typeof payload.modes !== "object") {
    return failed(payload.error && typeof payload.error === "object" ? payload.error : null);
  }
  const { route, sase_block: block, machine } = payload;
  const projectKey = route && typeof route.project === "string" ? route.project.trim() : "";
  const modes = {};
  for (const mode of TASK_CARD_AGENT_MODES) modes[mode] = taskCardAgentPreviewRow(payload.modes[mode]);
  return Object.freeze({
    ok: true,
    // The raw key is for the recipe check only. `project` is the name to show.
    projectKey,
    project: taskCardAgentSafeProject(projectKey),
    block: block && typeof block === "object" ? Object.freeze({
      present: block.present === true,
      digest: typeof block.digest === "string" ? block.digest : "",
      mode: TASK_CARD_AGENT_MODES.includes(block.mode) ? block.mode : "",
    }) : null,
    machine: machine && typeof machine === "object" ? Object.freeze({
      name: String(machine.name || "").toLowerCase(),
      named: machine.source === "block",
      known: machine.known === true,
      owner: String(machine.owner || ""),
    }) : null,
    modes: Object.freeze(modes),
  });
}

// Retired agent request spellings arming must clean up. They are foreign to
// the four-entry catalog, so the group add below would leave them on the
// line beside `#agent` (a mixed request the bridge refuses). Strip their
// unprotected occurrences first; code spans, links, and inline fields stay
// intact because only `foreign` occurrences are removed.
const TASK_CARD_AGENT_LEGACY_AGENT_TAG_NAMES = Object.freeze([
  "agent_plan",
  "agent_research",
]);

function taskCardAgentIsLegacyAgentTagName(name) {
  const key = String(name == null ? "" : name).toLowerCase();
  return TASK_CARD_AGENT_LEGACY_AGENT_TAG_NAMES.some(
    (candidate) => candidate === key,
  );
}

function taskCardAgentStripLegacyAgentTags(line, catalog) {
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
      taskCardAgentIsLegacyAgentTagName(entry.name),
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

// A live `#agent_plan` or `#agent_research`, or "". Bob refuses both.
function taskCardAgentRetiredTag(line) {
  const catalog = taskLineTagsBuiltinCatalog();
  const found = taskLineTagsRead(String(line || ""), catalog).foreign
    .find((entry) => taskCardAgentIsLegacyAgentTagName(entry.name));
  return found ? `#${String(found.name).toLowerCase()}` : "";
}

// The task line with its request added or taken away. Both directions drop
// the retired spellings, and neither toggles: arming an armed line keeps it.
function taskCardAgentTagEdit(rawLine, arm) {
  const catalog = taskLineTagsBuiltinCatalog();
  const stripped = taskCardAgentStripLegacyAgentTags(rawLine, catalog);
  if (!arm && !taskCardAgentCurrentTag(stripped)) return { ok: true, line: stripped };
  const result = taskLineTagsApply(stripped, catalog, [arm ? { add: "agent" } : { remove: "agent" }]);
  if (!result.ok) return { ok: false, message: result.message || "Could not change the task's tags" };
  return { ok: true, line: result.line };
}

// Run `sase bob preview` for the saved task. Resolves to the parsed report and
// never rejects. `signal` stops the process.
function runTaskCardAgentPreview(target, options = {}) {
  const opts = options && typeof options === "object" ? options : {};
  const fail = (code, message) => Promise.resolve(parseTaskCardAgentPreview(null, { code, message }));
  const desktop = () => fail("desktop_required", "Launching needs the desktop app. Tags (g) can still add #agent.");
  if (taskCardAgentIsMobile(opts)) return desktop();
  const args = taskCardAgentPreviewArgs(target);
  if (!args) return fail("invalid_target", "Could not find the task's note.");
  let { execFile } = opts;
  if (execFile === undefined) {
    const childProcess = requireOptionalNodeModule("child_process");
    execFile = childProcess && childProcess.execFile;
  }
  if (typeof execFile !== "function") return desktop();
  const settings = {
    env: taskCardAgentSpawnEnv(opts),
    cwd: String(opts.vaultBasePath || "").trim() || undefined,
    timeout: opts.timeoutMs > 0 ? opts.timeoutMs : TASK_CARD_AGENT_PREVIEW_TIMEOUT_MS,
    maxBuffer: TASK_CARD_AGENT_PREVIEW_MAX_BUFFER,
    ...(opts.signal ? { signal: opts.signal } : {}),
  };
  return new Promise((resolve) => {
    const started = (error, stdout, stderr) => {
      let fallback = null;
      if (error && error.code === "ENOENT") {
        fallback = { code: "sase_not_found", message: "Could not find the sase command on this computer." };
      } else if (error && (error.killed || error.signal === "SIGTERM" || error.code === "ETIMEDOUT")) {
        fallback = { code: "preview_timeout", message: "Checking this task took too long." };
      } else if (error) {
        fallback = { code: "preview_unavailable", message: String(stderr || "").trim().split("\n")[0].slice(0, 200) };
      }
      resolve(parseTaskCardAgentPreview(String(stdout || ""), fallback));
    };
    try {
      execFile(taskCardAgentFindSaseExecutable(opts) || "sase", args, settings, started);
    } catch (_error) {
      resolve(parseTaskCardAgentPreview(null, {
        code: "preview_unavailable", message: "Could not start the sase command.",
      }));
    }
  });
}
