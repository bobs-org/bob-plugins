function snippetsExpandHome(raw, home) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (!value) return "";
  const base = typeof home === "string" ? home : "";
  if (value === "~") return base;
  if (value.startsWith("~/")) {
    if (!base) return value.slice(2);
    return base.replace(/\/+$/, "") + "/" + value.slice(2);
  }
  return value;
}

function snippetsHomeDir(options = {}) {
  if (typeof options.home === "string") return options.home;
  const env = options.env || (typeof process !== "undefined" ? process.env : {}) || {};
  if (env.HOME) return env.HOME;
  try {
    const osMod = options.os || SnippetsOs;
    if (osMod && typeof osMod.homedir === "function") return osMod.homedir();
  } catch (error) {
    // Fall through.
  }
  return "";
}

function snippetsExecutableCandidatePaths(home) {
  const base = typeof home === "string" ? home : "";
  return SNIPPETS_EXECUTABLE_CANDIDATES
    .map((entry) => (entry.startsWith("/") ? entry : base ? base.replace(/\/+$/, "") + "/" + entry : ""))
    .filter(Boolean);
}

function snippetsPathExists(candidate, options = {}) {
  if (typeof options.existsSync === "function") {
    try {
      return Boolean(options.existsSync(candidate));
    } catch (error) {
      return false;
    }
  }
  const fsMod = options.fs || SnippetsFs;
  if (fsMod && typeof fsMod.existsSync === "function") {
    try {
      return Boolean(fsMod.existsSync(candidate));
    } catch (error) {
      return false;
    }
  }
  return false;
}

function snippetsIsAbsolutePath(value) {
  return typeof value === "string" && value.startsWith("/");
}

function snippetsResolveExecutable(override, options = {}) {
  const env = options.env || (typeof process !== "undefined" ? process.env : {}) || {};
  const home = snippetsHomeDir(options);
  const tried = [];
  const expanded = snippetsExpandHome(override, home);
  if (expanded) {
    if (!snippetsIsAbsolutePath(expanded)) {
      return { path: "", source: "invalid-override", tried, error: "not-absolute" };
    }
    if (!snippetsPathExists(expanded, options)) {
      return { path: "", source: "invalid-override", tried: [expanded], error: "not-runnable" };
    }
    return { path: expanded, source: "config", tried };
  }
  for (const candidate of snippetsExecutableCandidatePaths(home)) {
    tried.push(candidate);
    if (snippetsPathExists(candidate, options)) {
      return { path: candidate, source: "candidate", tried };
    }
  }
  return { path: "snipstop", source: "path", tried, env: snippetsChildEnv(env, home, options) };
}

function snippetsChildEnv(parent, home, options = {}) {
  const env = Object.assign({}, parent || {});
  const pathMod = options.pathModule || SnippetsPath;
  const delimiter = pathMod && typeof pathMod.delimiter === "string" ? pathMod.delimiter : ":";
  const candidateDirs = snippetsExecutableCandidatePaths(home)
    .map((candidate) => {
      const slash = candidate.lastIndexOf("/");
      return slash > 0 ? candidate.slice(0, slash) : "";
    })
    .filter(Boolean);
  const currentPath = typeof env.PATH === "string" ? env.PATH : "";
  const present = new Set(currentPath.split(delimiter).filter(Boolean));
  const prepended = candidateDirs.filter((dir) => !present.has(dir));
  if (prepended.length > 0) {
    env.PATH = [...prepended, ...(currentPath ? [currentPath] : [])].join(delimiter);
  }
  return env;
}

function snippetsResolveConfigPath(override, options = {}) {
  const env = options.env || (typeof process !== "undefined" ? process.env : {}) || {};
  const home = snippetsHomeDir(options);
  const expandedOverride = snippetsExpandHome(override, home);
  if (expandedOverride) return expandedOverride;
  if (env.SNIPSTOP_CONFIG && String(env.SNIPSTOP_CONFIG).trim()) {
    return snippetsExpandHome(String(env.SNIPSTOP_CONFIG).trim(), home);
  }
  if (env.XDG_CONFIG_HOME && String(env.XDG_CONFIG_HOME).trim()) {
    const xdg = snippetsExpandHome(String(env.XDG_CONFIG_HOME).trim(), home);
    return xdg.replace(/\/+$/, "") + "/snipstop/snippets.yml";
  }
  return (home ? home.replace(/\/+$/, "") : "") + "/.config/snipstop/snippets.yml";
}

function snippetsStatIdentity(stat) {
  if (!stat) return null;
  return {
    dev: stat.dev,
    ino: stat.ino,
    size: stat.size,
    mtimeMs: stat.mtimeMs,
  };
}

function snippetsStatsMatch(left, right) {
  if (!left || !right) return false;
  return left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs;
}

function snippetsDeepestExistingDir(filePath, options = {}) {
  const pathMod = options.pathModule || SnippetsPath;
  const dirname = pathMod && typeof pathMod.dirname === "function"
    ? (value) => pathMod.dirname(value)
    : (value) => value.replace(/\/+$/, "").replace(/\/[^/]+$/, "") || "/";
  let candidate = dirname(filePath);
  const exists = (dir) => {
    if (typeof options.statSync === "function") {
      try {
        const stat = options.statSync(dir);
        return Boolean(stat && (stat.isDirectory ? stat.isDirectory() : true));
      } catch (error) {
        return false;
      }
    }
    return snippetsPathExists(dir, options);
  };
  while (candidate && candidate !== "/") {
    if (exists(candidate)) return candidate;
    const parent = dirname(candidate);
    if (parent === candidate) break;
    candidate = parent;
  }
  return candidate || "/";
}

function snippetsExecFile(binary, args, options = {}) {
  return new Promise((resolve) => {
    const runner = options.execFile ||
      (options.childProcess && options.childProcess.execFile) ||
      (SnippetsChildProcess && SnippetsChildProcess.execFile);
    if (typeof runner !== "function") {
      resolve({ ok: false, error: "missing-cli", code: "ENOENT", stdout: "", stderr: "" });
      return;
    }
    runner(binary, args, {
      timeout: options.timeout || SNIPPETS_STORE_TIMEOUT_MS,
      maxBuffer: options.maxBuffer || SNIPPETS_STORE_MAX_BUFFER,
      env: options.env,
      windowsHide: true,
    }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        error,
        code: error && error.code,
        stdout: String(stdout || ""),
        stderr: String(stderr || ""),
      });
    });
  });
}

function snippetsParseCheckPayload(stdout) {
  try {
    const payload = JSON.parse(String(stdout || ""));
    return payload && typeof payload === "object" ? payload : null;
  } catch (error) {
    return null;
  }
}

function snippetsCreateStore(options = {}) {
  // Share the watcher and reload queue, but never the last good snapshot.
  const store = {
    sase: {
      snapshot: snippetsBuildFallbackSnapshot("sase"),
      lastGood: null,
      status: { kind: "fallback", reason: "init" },
    },
    settings: Object.assign({}, snippetsDefaultSettings(), options.settings || {}),
    snapshot: snippetsBuildFallbackSnapshot(),
    lastGood: null,
    status: { kind: "fallback", reason: "init" },
    generation: 0,
    inflight: null,
    queued: false,
    watchers: [],
    debounceTimer: null,
    disposed: false,
    onChange: typeof options.onChange === "function" ? options.onChange : null,
    options,
  };

  function emit() {
    if (typeof store.onChange === "function") {
      try { store.onChange(store); } catch (error) { /* status-only */ }
    }
  }

  function currentOptions() {
    return Object.assign({}, store.options, {
      settings: store.settings,
      env: store.options.env,
      home: store.options.home,
      fs: store.options.fs,
      existsSync: store.options.existsSync,
      statSync: store.options.statSync,
      execFile: store.options.execFile,
      childProcess: store.options.childProcess,
      pathModule: store.options.pathModule,
      os: store.options.os,
      watch: store.options.watch,
      setTimeout: store.options.setTimeout,
      clearTimeout: store.options.clearTimeout,
    });
  }

  async function runReload(generation, scope, target) {
    function installSnapshot(snapshot, status) {
      target.snapshot = snapshot;
      target.status = status;
      if (snapshot && snapshot.source === "cli") target.lastGood = snapshot;
    }

    function installFallback(reason) {
      installSnapshot(snippetsBuildFallbackSnapshot(scope), { kind: "fallback", reason });
    }

    function retainOrFallback(reason) {
      if (target.lastGood) {
        installSnapshot(target.lastGood, { kind: "stale", reason });
        return;
      }
      installFallback(reason);
    }

    const opts = currentOptions();
    const settings = store.settings;
    const resolved = snippetsResolveExecutable(settings.executablePath, opts);
    if (resolved.error === "not-absolute" || resolved.error === "not-runnable") {
      retainOrFallback("invalid-executable");
      return;
    }
    const configPath = snippetsResolveConfigPath(settings.configPath, opts);
    const configOverridden = Boolean(String(settings.configPath || "").trim());
    if (!snippetsPathExists(configPath, opts)) {
      installFallback("missing-config");
      return;
    }
    const binary = resolved.path;
    const env = resolved.env || snippetsChildEnv(
      opts.env || (typeof process !== "undefined" ? process.env : {}) || {},
      snippetsHomeDir(opts),
      opts,
    );
    const extra = configOverridden ? ["--config", configPath] : [];
    const statSync = opts.statSync || (opts.fs && opts.fs.statSync) || (SnippetsFs && SnippetsFs.statSync);

    function statConfig() {
      if (typeof statSync !== "function") return { size: 0, mtimeMs: 0, dev: 0, ino: 0 };
      try {
        return snippetsStatIdentity(statSync(configPath));
      } catch (error) {
        return null;
      }
    }

    async function pairOnce() {
      const before = statConfig();
      const check = await snippetsExecFile(
        binary,
        ["check", "--scope", scope, "--strict", "--json", ...extra],
        Object.assign({}, opts, { env }),
      );
      if (generation !== store.generation) return { stale: true };
      if (check.code === "ENOENT") {
        installFallback("missing-cli");
        return { done: true };
      }
      const payload = snippetsParseCheckPayload(check.stdout);
      if (!check.ok || !payload || payload.ok !== true) {
        retainOrFallback("check-failed");
        return { done: true };
      }
      const exported = await snippetsExecFile(
        binary,
        ["export", "--scope", scope, "--format", "json", "--offsets", "utf16", ...extra],
        Object.assign({}, opts, { env }),
      );
      if (generation !== store.generation) return { stale: true };
      if (exported.code === "ENOENT") {
        installFallback("missing-cli");
        return { done: true };
      }
      if (!exported.ok) {
        retainOrFallback("export-failed");
        return { done: true };
      }
      const after = statConfig();
      if (before && after && !snippetsStatsMatch(before, after)) {
        return { raced: true };
      }
      let document;
      try {
        document = JSON.parse(String(exported.stdout || ""));
      } catch (error) {
        retainOrFallback("export-failed");
        return { done: true };
      }
      try {
        const snapshot = snippetsParseExportDocument(document, scope);
        installSnapshot(snapshot, { kind: "ok", reason: "cli" });
      } catch (error) {
        retainOrFallback("export-failed");
      }
      return { done: true };
    }

    let result = await pairOnce();
    if (result && result.raced) result = await pairOnce();
    if (result && result.raced) retainOrFallback("stat-race");
  }

  async function reload() {
    if (store.disposed) return store;
    if (store.inflight) {
      store.queued = true;
      return store.inflight;
    }
    store.generation += 1;
    const generation = store.generation;
    store.inflight = (async () => {
      try {
        await Promise.all([
          runReload(generation, "obsidian", store),
          runReload(generation, "sase", store.sase),
        ]);
        if (!store.disposed) emit();
      } finally {
        store.inflight = null;
        if (store.queued && !store.disposed) {
          store.queued = false;
          await reload();
        }
      }
      return store;
    })();
    return store.inflight;
  }

  function clearWatchers() {
    for (const watcher of store.watchers) {
      try {
        if (watcher && typeof watcher.close === "function") watcher.close();
      } catch (error) {
        // Best-effort teardown.
      }
    }
    store.watchers = [];
    if (store.debounceTimer != null) {
      const clear = store.options.clearTimeout ||
        (typeof clearTimeout === "function" ? clearTimeout : null);
      if (clear) clear(store.debounceTimer);
      store.debounceTimer = null;
    }
  }

  function scheduleReload() {
    if (store.disposed) return;
    const startTimer = store.options.setTimeout ||
      (typeof setTimeout === "function" ? setTimeout : null);
    const clear = store.options.clearTimeout ||
      (typeof clearTimeout === "function" ? clearTimeout : null);
    if (!startTimer) {
      void reload();
      return;
    }
    if (store.debounceTimer != null && clear) clear(store.debounceTimer);
    store.debounceTimer = startTimer(() => {
      store.debounceTimer = null;
      void reload();
    }, SNIPPETS_WATCH_DEBOUNCE_MS);
    if (store.debounceTimer && typeof store.debounceTimer.unref === "function") {
      store.debounceTimer.unref();
    }
  }

  function startWatch() {
    clearWatchers();
    if (store.disposed) return;
    const opts = currentOptions();
    const configPath = snippetsResolveConfigPath(store.settings.configPath, opts);
    const watchFn = opts.watch || (opts.fs && opts.fs.watch) || (SnippetsFs && SnippetsFs.watch);
    if (typeof watchFn !== "function") return;
    const root = snippetsDeepestExistingDir(configPath, opts);
    try {
      const watcher = watchFn(root, { persistent: false }, (event, filename) => {
        const name = filename == null ? "" : String(filename);
        if (name === "snipstop" || name.endsWith("/snipstop") || name === "snippets.yml") {
          startWatch();
        }
        scheduleReload();
      });
      if (watcher) store.watchers.push(watcher);
    } catch (error) {
      // Watcher is best-effort; checkOnFocus covers the absent-config case.
    }
  }

  function checkOnFocus() {
    if (store.disposed) return;
    const opts = currentOptions();
    const configPath = snippetsResolveConfigPath(store.settings.configPath, opts);
    if (snippetsPathExists(configPath, opts) &&
        (store.status.kind === "fallback" || store.sase.status.kind === "fallback")) {
      void reload();
    }
  }

  function dispose() {
    store.disposed = true;
    store.queued = false;
    clearWatchers();
  }

  function updateSettings(next) {
    store.settings = Object.assign({}, store.settings, next || {});
  }

  store.reload = reload;
  store.startWatch = startWatch;
  store.checkOnFocus = checkOnFocus;
  store.dispose = dispose;
  store.updateSettings = updateSettings;
  store.resolveExecutable = (override, extra) => snippetsResolveExecutable(
    override === undefined ? store.settings.executablePath : override,
    Object.assign({}, currentOptions(), extra || {}),
  );
  store.resolveConfigPath = (override, extra) => snippetsResolveConfigPath(
    override === undefined ? store.settings.configPath : override,
    Object.assign({}, currentOptions(), extra || {}),
  );
  return store;
}

async function snippetsStartStore(store) {
  if (!store) return store;
  await store.reload();
  store.startWatch();
  return store;
}
