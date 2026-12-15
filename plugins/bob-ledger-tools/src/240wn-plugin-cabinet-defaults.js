// Property-card cabinet defaults from Bob's config.yml `cabinets:` block.
// Every cabinet starts closed on a note's first paint in a session unless
// the block opens it for that card type. Open or closed stays session-only
// view state: never frontmatter, never a vault write, never a bob spawn.
// Mirrors the `plan:` loader contract in 320-plan-lane-and-config.js:
// same injectable options, same stat-keyed cache, live edits reach a
// cabinet with no session choice on its next paint.
const PROPERTY_CARD_CABINET_DEFAULT_TYPES = Object.freeze([
  "album",
  "record",
  "day",
  "week",
  "quarter",
  "year",
  "bank",
  "root",
  "area",
  "project",
  "notebook",
  "prose",
  "ref",
  "track",
]);

function propertyCardCabinetDefaultsNormalizeType(raw) {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "all") return "all";
  if (normalized === "article") return "prose";
  if (Object.prototype.hasOwnProperty.call(PROPERTY_CARD_CABINET_KINDS, normalized)) {
    void normalized;
  }
  if (PROPERTY_CARD_CABINET_DEFAULT_TYPES.includes(normalized)) return normalized;
  return null;
}

function propertyCardCabinetDefaultsNormalizeKind(raw) {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return null;
  if (normalized === "all") return "all";
  if (normalized === "records") return "outline";
  if (Object.prototype.hasOwnProperty.call(PROPERTY_CARD_CABINET_KINDS, normalized)) return normalized;
  return null;
}

function propertyCardCabinetDefaultsNormalizeOpen(raw) {
  if (typeof raw !== "string") return null;
  const normalized = raw.trim().toLowerCase();
  if (normalized === "open") return true;
  if (normalized === "closed") return false;
  return null;
}

function propertyCardCabinetDefaultsNormalizeRule(raw) {
  const open = propertyCardCabinetDefaultsNormalizeOpen(raw);
  if (open !== null) return Object.freeze({ type: "fixed", open });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  let keys = [];
  try { keys = Object.keys(raw); } catch (_) { return null; }
  if (keys.length !== 1 || keys[0] !== "open_up_to" || !Object.prototype.hasOwnProperty.call(raw, "open_up_to")) return null;
  const max = raw.open_up_to;
  if (typeof max !== "number" || !Number.isInteger(max) || max < 0) return null;
  return Object.freeze({ type: "upTo", max });
}

let propertyCardCabinetDefaultsCache = { key: null, result: null };
const propertyCardCabinetDefaultsWarned = new Set();

function resetPropertyCardCabinetDefaultsCache() {
  propertyCardCabinetDefaultsCache = { key: null, result: null };
  try { propertyCardCabinetDefaultsWarned.clear(); } catch (_) {}
  if (typeof resetSharedConfigSnapshotCache === "function") { try { resetSharedConfigSnapshotCache(); } catch (_) {} }
}

function propertyCardCabinetDefaultsConfigPath(options = {}) {
  if (typeof sharedConfigPath === "function") {
    try {
      if (typeof options.configPath === "string" && options.configPath) return options.configPath;
      return sharedConfigPath(options);
    } catch (_) {}
  }
  try {
    if (typeof options.configPath === "string" && options.configPath) return options.configPath;
  } catch (_) {}
  try {
    if (typeof planConfigPath === "function") return planConfigPath(options);
  } catch (_) {}
  return "bob/config.yml";
}

function propertyCardCabinetDefaultsFromParsed(parsed, status, configPath, fingerprint, cacheKey) {
  if (status === "missing") {
    return { rules: {}, invalid: false, warnings: [], configPath, fingerprint };
  }
  if (status === "invalid" || !parsed) {
    return { rules: {}, invalid: true, warnings: [], configPath, fingerprint };
  }
  const root = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  const block = root && root.cabinets !== undefined ? root.cabinets : undefined;
  if (block === undefined) {
    return { rules: {}, invalid: false, warnings: [], configPath, fingerprint };
  }
  if (!block || typeof block !== "object" || Array.isArray(block)) {
    const result = { rules: {}, invalid: true, warnings: ["cabinets"], configPath, fingerprint };
    try { propertyCardCabinetDefaultsWarnOnce(cacheKey || configPath, configPath, result.warnings); } catch (_) {}
    return result;
  }
  const rules = {};
  const warnings = [];
  for (const rawType of Object.keys(block)) {
    const type = propertyCardCabinetDefaultsNormalizeType(rawType);
    const typeValue = block[rawType];
    if (type === null || !typeValue || typeof typeValue !== "object" || Array.isArray(typeValue)) {
      warnings.push(`cabinets.${String(rawType).trim() || rawType}`);
      continue;
    }
    for (const rawCabinet of Object.keys(typeValue)) {
      const kind = propertyCardCabinetDefaultsNormalizeKind(rawCabinet);
      const rule = propertyCardCabinetDefaultsNormalizeRule(typeValue[rawCabinet]);
      if (kind === null || rule === null) {
        warnings.push(`cabinets.${String(rawType).trim() || rawType}.${String(rawCabinet).trim() || rawCabinet}`);
        continue;
      }
      if (!rules[type]) rules[type] = {};
      rules[type][kind] = rule;
    }
  }
  for (const type of Object.keys(rules)) Object.freeze(rules[type]);
  Object.freeze(rules);
  const result = { rules, invalid: warnings.length > 0, warnings, configPath, fingerprint };
  if (warnings.length > 0) {
    try { propertyCardCabinetDefaultsWarnOnce(cacheKey || configPath, configPath, warnings); } catch (_) {}
  }
  return result;
}

function loadPropertyCardCabinetDefaults(options = {}) {
  const configPath = propertyCardCabinetDefaultsConfigPath(options);
  const fallbackFingerprint = configPath;
  const platform = options.Platform === undefined
    ? (typeof Platform !== "undefined" ? Platform : undefined)
    : options.Platform;
  if (platform && platform.isDesktopApp === false) {
    return { rules: {}, invalid: false, warnings: [], configPath, fingerprint: fallbackFingerprint };
  }
  let fsModule = null;
  try {
    fsModule = options.fsModule === undefined
      ? (typeof planRequireOptionalNodeModule === "function" ? planRequireOptionalNodeModule("fs") : null)
      : options.fsModule;
  } catch (_) {
    fsModule = null;
  }
  if (!fsModule || typeof fsModule.readFileSync !== "function") {
    return { rules: {}, invalid: false, warnings: [], configPath, fingerprint: fallbackFingerprint };
  }
  let yamlParser = null;
  try {
    yamlParser = options.parseYaml === undefined
      ? (typeof parseYaml === "function" ? parseYaml : null)
      : options.parseYaml;
  } catch (_) {
    yamlParser = null;
  }
  if (typeof yamlParser !== "function") {
    return { rules: {}, invalid: false, warnings: [], configPath, fingerprint: fallbackFingerprint };
  }
  let sharedSnapshot = null;
  if (typeof sharedConfigSnapshot === "function") {
    try {
      sharedSnapshot = sharedConfigSnapshot({ configPath, env: options.env, osModule: options.osModule, fsModule, parseYaml: yamlParser });
    } catch (_) {
      sharedSnapshot = null;
    }
    if (sharedSnapshot && (sharedSnapshot.status === "ok" || sharedSnapshot.status === "invalid" || sharedSnapshot.status === "missing")) {
      const fingerprint = sharedSnapshot.fingerprint !== null && sharedSnapshot.fingerprint !== undefined ? `${configPath}\n${sharedSnapshot.fingerprint}` : fallbackFingerprint;
      const cacheKey = sharedSnapshot.fingerprint === null ? null : fingerprint;
      if (cacheKey !== null && propertyCardCabinetDefaultsCache.key === cacheKey && propertyCardCabinetDefaultsCache.result) {
        return propertyCardCabinetDefaultsCache.result;
      }
      const result = propertyCardCabinetDefaultsFromParsed(sharedSnapshot.status === "ok" ? sharedSnapshot.parsed : null, sharedSnapshot.status, configPath, fingerprint, cacheKey);
      if (cacheKey !== null) {
        propertyCardCabinetDefaultsCache = { key: cacheKey, result };
      }
      return result;
    }
  }
  let statKey = null;
  try {
    statKey = typeof planCapsStatKey === "function" ? planCapsStatKey(fsModule, configPath) : null;
  } catch (_) {
    statKey = null;
  }
  const fingerprint = statKey === null ? fallbackFingerprint : `${configPath}\n${statKey}`;
  const cacheKey = statKey === null ? null : fingerprint;
  if (cacheKey !== null && propertyCardCabinetDefaultsCache.key === cacheKey && propertyCardCabinetDefaultsCache.result) {
    return propertyCardCabinetDefaultsCache.result;
  }
  const readUncached = () => {
    let rawConfig = null;
    try {
      rawConfig = fsModule.readFileSync(configPath, "utf8");
    } catch (error) {
      const missing = error && error.code === "ENOENT";
      return {
        rules: {},
        invalid: missing ? false : true,
        warnings: [],
        configPath,
        fingerprint,
      };
    }
    let parsed = null;
    try {
      parsed = yamlParser(rawConfig);
    } catch (_) {
      return { rules: {}, invalid: true, warnings: [], configPath, fingerprint };
    }
    const root = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
    const block = root && root.cabinets !== undefined ? root.cabinets : undefined;
    if (block === undefined) {
      return { rules: {}, invalid: false, warnings: [], configPath, fingerprint };
    }
    if (!block || typeof block !== "object" || Array.isArray(block)) {
      const result = { rules: {}, invalid: true, warnings: ["cabinets"], configPath, fingerprint };
      propertyCardCabinetDefaultsWarnOnce(cacheKey || configPath, configPath, result.warnings);
      return result;
    }
    const rules = {};
    const warnings = [];
    for (const rawType of Object.keys(block)) {
      const type = propertyCardCabinetDefaultsNormalizeType(rawType);
      const typeValue = block[rawType];
      if (type === null || !typeValue || typeof typeValue !== "object" || Array.isArray(typeValue)) {
        warnings.push(`cabinets.${String(rawType).trim() || rawType}`);
        continue;
      }
      for (const rawCabinet of Object.keys(typeValue)) {
        const kind = propertyCardCabinetDefaultsNormalizeKind(rawCabinet);
        const rule = propertyCardCabinetDefaultsNormalizeRule(typeValue[rawCabinet]);
        if (kind === null || rule === null) {
          warnings.push(`cabinets.${String(rawType).trim() || rawType}.${String(rawCabinet).trim() || rawCabinet}`);
          continue;
        }
        if (!rules[type]) rules[type] = {};
        rules[type][kind] = rule;
      }
    }
    for (const type of Object.keys(rules)) Object.freeze(rules[type]);
    Object.freeze(rules);
    const result = { rules, invalid: warnings.length > 0, warnings, configPath, fingerprint };
    if (warnings.length > 0) {
      propertyCardCabinetDefaultsWarnOnce(cacheKey || configPath, configPath, warnings);
    }
    return result;
  };
  const result = readUncached();
  if (cacheKey !== null) {
    propertyCardCabinetDefaultsCache = { key: cacheKey, result };
  }
  return result;
}

function propertyCardCabinetDefaultsWarnOnce(fingerprint, configPath, warnings) {
  try {
    if (propertyCardCabinetDefaultsWarned.has(fingerprint)) return;
    propertyCardCabinetDefaultsWarned.add(fingerprint);
    if (typeof console !== "undefined" && typeof console.warn === "function") {
      console.warn(`bob-ledger-tools: ignoring invalid cabinets config at ${configPath}: ${warnings.join(", ")}`);
    }
  } catch (_) {}
}

function propertyCardCabinetConfiguredRule(species, kind, options = {}) {
  const rawKind = typeof kind === "string" ? kind.trim().toLowerCase() : "";
  // Legacy spelling: `records` normalizes to `outline`, as `article` does to
  // `prose` for card types, so an old `cabinets.track.records` rule keeps
  // opening the track Outline.
  const normalizedKind = rawKind === "records" ? "outline" : rawKind;
  if (!normalizedKind || !Object.prototype.hasOwnProperty.call(PROPERTY_CARD_CABINET_KINDS, normalizedKind)) {
    return null;
  }
  let effective = null;
  try {
    const raw = species !== undefined && species !== null && species !== ""
      ? species
      : options.species;
    effective = propertyCardCabinetDefaultsNormalizeType(typeof raw === "string" ? raw : "");
  } catch (_) {
    effective = null;
  }
  let snapshot = null;
  try {
    snapshot = loadPropertyCardCabinetDefaults(options);
  } catch (_) {
    snapshot = null;
  }
  const rules = snapshot && snapshot.rules && typeof snapshot.rules === "object" ? snapshot.rules : {};
  const at = (type, cabinet) => {
    try {
      const row = rules[type];
      if (row && Object.prototype.hasOwnProperty.call(row, cabinet)) return row[cabinet];
    } catch (_) {}
    return undefined;
  };
  // Track Card content cabinets duplicate catalogs shown in the page body, so
  // only an explicit track rule may open them. Keep this in rule resolution
  // so latched defaults and other callers share the same policy.
  if (effective === "track" && ["outline", "tracks"].includes(normalizedKind)) {
    const direct = at("track", normalizedKind);
    return direct === undefined ? null : direct;
  }
  if (effective) {
    const direct = at(effective, normalizedKind);
    if (direct !== undefined) return direct;
    const typeAll = at(effective, "all");
    if (typeAll !== undefined) return typeAll;
  }
  const allKind = at("all", normalizedKind);
  if (allKind !== undefined) return allKind;
  const allAll = at("all", "all");
  if (allAll !== undefined) return allAll;
  return null;
}

// The rule that names this cabinet itself, for this card type or for `all`
// types, ignoring `all` cabinet wildcards. Null when the config names none.
// The merged Outline uses it to let a Beats rule stand in for Outline's own.
function propertyCardCabinetConfiguredOwnRule(species, kind, options = {}) {
  try {
    const type = propertyCardCabinetDefaultsNormalizeType(typeof species === "string" ? species : "");
    const cabinet = propertyCardCabinetDefaultsNormalizeKind(typeof kind === "string" ? kind : "");
    if (!cabinet || cabinet === "all") return null;
    const rules = loadPropertyCardCabinetDefaults(options)?.rules || {};
    for (const row of [type && type !== "all" ? rules[type] : null, rules.all]) {
      if (row && Object.prototype.hasOwnProperty.call(row, cabinet)) return row[cabinet];
    }
  } catch (_) {}
  return null;
}

function propertyCardCabinetConfiguredOpen(species, kind, options = {}) {
  const rule = propertyCardCabinetConfiguredRule(species, kind, options);
  if (rule?.type === "fixed") return rule.open === true;
  if (rule?.type === "upTo") {
    const count = options && options.count;
    return Number.isInteger(count) && count >= 1 && count <= rule.max;
  }
  return false;
}
