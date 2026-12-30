// Shared config snapshot loader. Keep this fragment byte-identical in
// block-id-prompt, bob-ledger-tools, bob-navigation-hotkeys, and
// task-status-cycler.
// No cross-plugin imports: the four copies share one cache through a
// versioned renderer-local registry on globalThis. Injected test
// filesystem/parser identities stay isolated through weak keys; only the
// current snapshot per path is retained with bounded path retention.
const SHARED_CONFIG_TWIN_VERSION = 1;
const SHARED_CONFIG_REGISTRY_SYMBOL = Symbol.for("bob.sharedConfig.snapshot.v1");
const SHARED_CONFIG_MAX_PATHS = 32;
const SHARED_CONFIG_RELATIVE_PATH = "bob/config.yml";

function sharedConfigRequireOptionalNodeModule(name) {
  try {
    if (typeof require !== "function") return null;
    return require(name);
  } catch (_error) {
    return null;
  }
}

function sharedConfigTrimSlashes(value, side) {
  const text = String(value || "");
  if (side === "left") return text.replace(/^\/+/, "");
  if (side === "right") return text.replace(/\/+$/, "");
  return text.replace(/^\/+|\/+$/g, "");
}

function sharedConfigJoinPathSegments(firstSegment, ...restSegments) {
  const first = sharedConfigTrimSlashes(firstSegment, "right");
  const rest = restSegments
    .map((segment) => sharedConfigTrimSlashes(segment, "both"))
    .filter((segment) => segment.length > 0);
  return [first, ...rest].filter((segment) => segment.length > 0).join("/");
}

function sharedConfigHomeDir(osModule, env) {
  if (osModule && typeof osModule.homedir === "function") {
    try {
      const home = osModule.homedir();
      if (typeof home === "string" && home.trim()) return home;
    } catch (_error) {
      // Fall through to $HOME below.
    }
  }
  if (env && typeof env.HOME === "string" && env.HOME.trim()) return env.HOME;
  return "~";
}

// Unified path precedence: explicit configPath, nonblank XDG_CONFIG_HOME,
// os.homedir(), HOME, then the "~" fallback. Whitespace-only XDG/HOME values
// are ignored; joining matches the four legacy resolvers.
function sharedConfigPath(options = {}) {
  try {
    if (typeof options.configPath === "string" && options.configPath) return options.configPath;
  } catch (_error) {}
  const env = options.env || (typeof process !== "undefined" && process.env ? process.env : {});
  const osModule = options.osModule === undefined
    ? sharedConfigRequireOptionalNodeModule("os")
    : options.osModule;
  let xdg = null;
  try {
    if (env && typeof env.XDG_CONFIG_HOME === "string" && env.XDG_CONFIG_HOME.trim()) {
      xdg = env.XDG_CONFIG_HOME;
    }
  } catch (_error) {
    xdg = null;
  }
  let configHome = xdg;
  if (!configHome) {
    let homeDir = null;
    try {
      homeDir = sharedConfigHomeDir(osModule, env);
    } catch (_error) {
      homeDir = "~";
    }
    configHome = sharedConfigJoinPathSegments(homeDir, ".config");
  }
  return sharedConfigJoinPathSegments(configHome, SHARED_CONFIG_RELATIVE_PATH);
}

function sharedConfigRegistry() {
  const existing = globalThis[SHARED_CONFIG_REGISTRY_SYMBOL];
  if (existing && existing.version === SHARED_CONFIG_TWIN_VERSION) return existing;
  const created = {
    version: SHARED_CONFIG_TWIN_VERSION,
    byFs: new WeakMap(),
    fallback: new Map(),
    nullParser: { label: "null-parser" },
    counters: { stats: 0, reads: 0, parses: 0 },
  };
  try {
    globalThis[SHARED_CONFIG_REGISTRY_SYMBOL] = created;
  } catch (_error) {}
  return created;
}

function sharedConfigParserKey(registry, parseFn) {
  if (typeof parseFn === "function") return parseFn;
  return registry.nullParser;
}

function sharedConfigPathMap(registry, fsModule, parseFn, create) {
  const parserKey = sharedConfigParserKey(registry, parseFn);
  if (fsModule !== null && (typeof fsModule === "object" || typeof fsModule === "function")) {
    let byParser = null;
    try {
      byParser = registry.byFs.get(fsModule);
    } catch (_error) {
      byParser = null;
    }
    if (!byParser && create) {
      byParser = new WeakMap();
      try {
        registry.byFs.set(fsModule, byParser);
      } catch (_error) {}
    }
    if (!byParser) return null;
    let pathMap = null;
    try {
      pathMap = byParser.get(parserKey);
    } catch (_error) {
      pathMap = null;
    }
    if (!pathMap && create) {
      pathMap = new Map();
      try {
        byParser.set(parserKey, pathMap);
      } catch (_error) {}
    }
    return pathMap;
  }
  if (!create) return registry.fallback.get(parserKey) || null;
  let pathMap = registry.fallback.get(parserKey);
  if (!pathMap) {
    pathMap = new Map();
    registry.fallback.set(parserKey, pathMap);
  }
  return pathMap;
}

// Fingerprint a config path: "mtime:size" plus ctime/inode when available so
// atomic replacement and same-size rewrites invalidate. "missing" is a stable
// cacheable key (callers re-stat every access so creation recovers). Null
// means unknown (no statSync or a non-ENOENT stat failure): never cached.
function sharedConfigFingerprint(fsModule, configPath) {
  try {
    if (!fsModule || typeof fsModule.statSync !== "function") return null;
  } catch (_error) {
    return null;
  }
  try {
    const registry = sharedConfigRegistry();
    try {
      registry.counters.stats += 1;
    } catch (_error) {}
    const stat = fsModule.statSync(configPath);
    const mtime = stat && stat.mtimeMs !== undefined && stat.mtimeMs !== null
      ? stat.mtimeMs
      : stat && stat.mtime !== undefined && stat.mtime !== null
        ? Number(stat.mtime)
        : "?";
    const size = stat && stat.size !== undefined && stat.size !== null ? stat.size : "?";
    const ctime = stat && stat.ctimeMs !== undefined && stat.ctimeMs !== null
      ? stat.ctimeMs
      : stat && stat.ctime !== undefined && stat.ctime !== null
        ? Number(stat.ctime)
        : null;
    const ino = stat && stat.ino !== undefined && stat.ino !== null ? stat.ino : null;
    if (ctime !== null && ctime !== "?" && ino !== null) return `${mtime}:${size}:${ctime}:${ino}`;
    if (ctime !== null && ctime !== "?") return `${mtime}:${size}:${ctime}`;
    if (ino !== null) return `${mtime}:${size}:${ino}`;
    return `${mtime}:${size}`;
  } catch (error) {
    if (error && error.code === "ENOENT") return "missing";
    return null;
  }
}

function sharedConfigDeepFreeze(value, seen) {
  if (!value || typeof value !== "object") return value;
  try {
    seen = seen || new Set();
    if (seen.has(value)) return value;
    seen.add(value);
    if (Array.isArray(value)) {
      for (const entry of value) sharedConfigDeepFreeze(entry, seen);
    } else {
      for (const key of Object.keys(value)) sharedConfigDeepFreeze(value[key], seen);
    }
    Object.freeze(value);
  } catch (_error) {}
  return value;
}

function sharedConfigRemember(pathMap, configPath, entry) {
  try {
    if (pathMap.has(configPath)) pathMap.delete(configPath);
    while (pathMap.size >= SHARED_CONFIG_MAX_PATHS) {
      const oldest = pathMap.keys().next();
      if (oldest.done) break;
      pathMap.delete(oldest.value);
    }
    pathMap.set(configPath, entry);
  } catch (_error) {}
}

// Snapshot shape: { status, raw, parsed, parseError, fingerprint, statKey,
// configPath, errorCode }. Status is one of ok/missing/unreadable/invalid/
// unstable/unavailable. Parsed objects are deep-frozen so one caller cannot
// mutate another caller's view. Callers map every non-ok status to their own
// documented defaults; last-good is never served because the cache key is
// the fingerprint itself.
function sharedConfigSnapshot(options = {}) {
  const env = options.env || (typeof process !== "undefined" && process.env ? process.env : {});
  const osModule = options.osModule !== undefined
    ? options.osModule
    : sharedConfigRequireOptionalNodeModule("os");
  let configPath = null;
  try {
    configPath = typeof options.configPath === "string" && options.configPath
      ? options.configPath
      : sharedConfigPath({ env, osModule });
  } catch (_error) {
    configPath = typeof options.configPath === "string" && options.configPath
      ? options.configPath
      : "bob/config.yml";
  }
  const fsModule = options.fsModule !== undefined
    ? options.fsModule
    : sharedConfigRequireOptionalNodeModule("fs");
  if (!fsModule || typeof fsModule.readFileSync !== "function") {
    return {
      status: "unavailable", raw: undefined, parsed: undefined, parseError: undefined,
      fingerprint: null, statKey: null, configPath, errorCode: "unavailable",
    };
  }
  const hasParserOpt = Object.prototype.hasOwnProperty.call(options, "parseYaml");
  let parseFn = null;
  try {
    if (hasParserOpt) {
      parseFn = options.parseYaml;
    } else if (typeof parseYaml !== "undefined") {
      parseFn = parseYaml;
    } else {
      parseFn = null;
    }
  } catch (_error) {
    parseFn = hasParserOpt ? options.parseYaml : null;
  }
  if (parseFn !== null && typeof parseFn !== "function") parseFn = null;
  const registry = sharedConfigRegistry();
  const pathMap = sharedConfigPathMap(registry, fsModule, parseFn, true);

  const lookup = (fingerprint) => {
    if (fingerprint === null || !pathMap) return null;
    try {
      const cached = pathMap.get(configPath);
      if (cached && cached.fingerprint === fingerprint) return cached;
    } catch (_error) {}
    return null;
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const before = sharedConfigFingerprint(fsModule, configPath);
    if (before !== null) {
      const cached = lookup(before);
      if (cached) return cached;
    }
    let raw = null;
    try {
      try {
        registry.counters.reads += 1;
      } catch (_error) {}
      raw = fsModule.readFileSync(configPath, "utf8");
    } catch (readError) {
      const code = readError && readError.code ? String(readError.code) : "read-error";
      if (code === "ENOENT" || (readError && readError.code === "ENOENT")) {
        const missing = {
          status: "missing", raw: undefined, parsed: undefined, parseError: readError,
          fingerprint: "missing", statKey: "missing", configPath, errorCode: "missing",
        };
        if (before === "missing" && pathMap) sharedConfigRemember(pathMap, configPath, missing);
        else if (before === null) { /* unknown stat: do not cache */ }
        else {
          const afterMissing = sharedConfigFingerprint(fsModule, configPath);
          if (afterMissing === "missing" && pathMap) sharedConfigRemember(pathMap, configPath, missing);
        }
        return missing;
      }
      return {
        status: "unreadable", raw: undefined, parsed: undefined, parseError: readError,
        fingerprint: before, statKey: before, configPath, errorCode: code,
      };
    }
    const after = sharedConfigFingerprint(fsModule, configPath);
    if (before !== null && after !== null && before !== after) {
      if (attempt === 0) continue;
      return {
        status: "unstable", raw: undefined, parsed: undefined, parseError: undefined,
        fingerprint: after, statKey: after, configPath, errorCode: "unstable",
      };
    }
    const fingerprint = after !== null ? after : before;
    if (fingerprint === null) {
      if (parseFn) {
        try {
          try {
            registry.counters.parses += 1;
          } catch (_error) {}
          const parsed = parseFn(raw);
          sharedConfigDeepFreeze(parsed);
          return {
            status: "ok", raw, parsed, parseError: undefined,
            fingerprint: null, statKey: null, configPath, errorCode: null,
          };
        } catch (parseError) {
          return {
            status: "invalid", raw, parsed: undefined, parseError,
            fingerprint: null, statKey: null, configPath, errorCode: "invalid",
          };
        }
      }
      return {
        status: "ok", raw, parsed: undefined, parseError: undefined,
        fingerprint: null, statKey: null, configPath, errorCode: null,
      };
    }
    if (!parseFn) {
      const entry = {
        status: "ok", raw, parsed: undefined, parseError: undefined,
        fingerprint, statKey: fingerprint, configPath, errorCode: null,
      };
      if (pathMap) sharedConfigRemember(pathMap, configPath, entry);
      return entry;
    }
    let parsed = null;
    try {
      try {
        registry.counters.parses += 1;
      } catch (_error) {}
      parsed = parseFn(raw);
    } catch (parseError) {
      const entry = {
        status: "invalid", raw, parsed: undefined, parseError,
        fingerprint, statKey: fingerprint, configPath, errorCode: "invalid",
      };
      if (pathMap) sharedConfigRemember(pathMap, configPath, entry);
      return entry;
    }
    sharedConfigDeepFreeze(parsed);
    const entry = {
      status: "ok", raw, parsed, parseError: undefined,
      fingerprint, statKey: fingerprint, configPath, errorCode: null,
    };
    if (pathMap) sharedConfigRemember(pathMap, configPath, entry);
    return entry;
  }
  return {
    status: "unstable", raw: undefined, parsed: undefined, parseError: undefined,
    fingerprint: null, statKey: null, configPath, errorCode: "unstable",
  };
}

function resetSharedConfigSnapshotCache() {
  try {
    const registry = sharedConfigRegistry();
    try {
      registry.byFs = new WeakMap();
    } catch (_error) {}
    try {
      registry.fallback = new Map();
    } catch (_error) {}
    try {
      registry.counters.stats = 0;
      registry.counters.reads = 0;
      registry.counters.parses = 0;
    } catch (_error) {}
  } catch (_error) {}
}

function sharedConfigTestCounters() {
  try {
    const registry = sharedConfigRegistry();
    return { ...registry.counters };
  } catch (_error) {
    return { stats: 0, reads: 0, parses: 0 };
  }
}

function sharedConfigSnapshotSafe(options) {
  try {
    if (typeof sharedConfigSnapshot !== "function") return null;
    return sharedConfigSnapshot(options || {});
  } catch (_error) {
    return null;
  }
}

function sharedConfigCacheKey(configPath, fingerprint) {
  try {
    if (fingerprint === null || fingerprint === undefined) return null;
    return `${configPath}|${fingerprint}`;
  } catch (_error) {
    return null;
  }
}

// Shared boolean kill-switch fast path. Extract reads the boolean from parsed
// YAML (or returns undefined for missing/invalid). Returns { handled, value,
// key } when the snapshot decides; handled false means fall through to legacy.
function sharedConfigBooleanViaSnapshot(args, extract, defaultValue) {
  try {
    const snapshot = sharedConfigSnapshotSafe(args);
    if (!snapshot) return { handled: false };
    if (snapshot.status === "ok" && snapshot.parsed) {
      let value = defaultValue;
      try {
        const extracted = extract(snapshot.parsed);
        if (typeof extracted === "boolean") value = extracted;
        else if (extracted !== undefined && extracted !== null) value = defaultValue;
      } catch (_error) {}
      return { handled: true, value, key: sharedConfigCacheKey(args.configPath, snapshot.fingerprint) };
    }
    if (snapshot.status === "missing" || snapshot.status === "invalid") {
      return { handled: true, value: defaultValue, key: sharedConfigCacheKey(args.configPath, snapshot.fingerprint) };
    }
    return { handled: false };
  } catch (_error) {
    return { handled: false };
  }
}

// Shared raw-text fast path for scalar readers (cycler). Returns { handled,
// raw, key } on stable ok, { handled, missing } on missing, else unhandled.
function sharedConfigRawViaSnapshot(args) {
  try {
    const snapshot = sharedConfigSnapshotSafe(args);
    if (!snapshot) return { handled: false };
    if (snapshot.status === "ok" && typeof snapshot.raw === "string") {
      return { handled: true, raw: snapshot.raw, key: sharedConfigCacheKey(args.configPath, snapshot.fingerprint) };
    }
    if (snapshot.status === "missing" || snapshot.status === "invalid" || snapshot.status === "unreadable") {
      return { handled: true, missing: true, key: sharedConfigCacheKey(args.configPath, snapshot.fingerprint) };
    }
    return { handled: false };
  } catch (_error) {
    return { handled: false };
  }
}

try {
  if (typeof module !== "undefined" && module.exports) {
    module.exports.helpers = Object.assign({}, module.exports.helpers || {}, {
      SHARED_CONFIG_TWIN_VERSION,
      SHARED_CONFIG_MAX_PATHS,
      sharedConfigPath,
      sharedConfigFingerprint,
      sharedConfigSnapshot,
      sharedConfigSnapshotSafe,
      sharedConfigCacheKey,
      sharedConfigBooleanViaSnapshot,
      sharedConfigRawViaSnapshot,
      resetSharedConfigSnapshotCache,
      sharedConfigTestCounters,
    });
  }
} catch (_error) {}
