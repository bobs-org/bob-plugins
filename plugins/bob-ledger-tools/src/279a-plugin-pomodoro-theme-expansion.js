// --- Pomodoro themes: type expansion mirror and persisted report ---------
// Pure JS mirror of bob-cli `pomodoro_themes::type_expansion` plus
// persisted last-good `bob themes list -a -f json` snapshot helpers for
// 0 ms cold-start and mobile warm accelerators.

const POMODORO_THEMES_PLUGIN_DATA_KEY = "pomodoroThemes";
const POMODORO_THEME_RESERVED_CLOCK_NAMES = Object.freeze([
  "off",
  "on",
  "offclock",
  "off-clock",
  "untracked",
]);
const POMODORO_THEME_RESERVED_AGENT_NAMES = Object.freeze([
  "agent",
  "agent_plan",
  "agent_research",
]);

// Mirror of `clock_tags::is_reserved_prefix`.
function pomodoroThemeIsReservedClockPrefix(prefix) {
  const slug = pomodoroThemeSelectorSlug(prefix);
  const key = pomodoroThemeNormalizeKey(prefix);
  return POMODORO_THEME_RESERVED_CLOCK_NAMES.some((name) => {
    const nameSlug = pomodoroThemeSelectorSlug(name);
    const nameKey = pomodoroThemeNormalizeKey(name);
    return (
      (Boolean(slug) && nameSlug.startsWith(slug)) ||
      (Boolean(key) && nameKey.startsWith(key))
    );
  });
}

// Mirror of `agent_tags::is_reserved_type_name`.
function pomodoroThemeIsReservedAgentTypeName(name) {
  const key = pomodoroThemeNormalizeKey(name);
  return POMODORO_THEME_RESERVED_AGENT_NAMES.includes(key);
}

function pomodoroThemeSanitizeAccelerator(name, hidden, rawAccelerator) {
  if (hidden === true || typeof rawAccelerator !== "string") {
    return null;
  }
  if (!/^[a-zA-Z]$/.test(rawAccelerator)) {
    return null;
  }
  const letter = pomodoroThemeAsciiLower(rawAccelerator);
  if (!pomodoroThemeSelectorSlug(name).includes(letter)) {
    return null;
  }
  if (pomodoroThemeIsReservedClockPrefix(letter)) {
    return null;
  }
  return letter;
}

function pomodoroThemeSanitizeConfiguredList(rawEntries) {
  if (!Array.isArray(rawEntries) || rawEntries.length === 0) {
    return null;
  }
  const entries = [];
  const seenKeys = new Set();
  for (const raw of rawEntries) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const name = typeof raw.name === "string" ? raw.name : "";
    if (!name.trim()) {
      continue;
    }
    const keySource =
      typeof raw.key === "string" && raw.key.trim() ? raw.key : name;
    const key = pomodoroThemeNormalizeKey(keySource);
    if (!key || seenKeys.has(key)) {
      continue;
    }
    seenKeys.add(key);
    const hidden = raw.hidden === true;
    const accelerator = pomodoroThemeSanitizeAccelerator(
      name,
      hidden,
      raw.accelerator,
    );
    entries.push({ name, key, hidden, accelerator });
  }
  if (entries.length === 0) {
    return null;
  }
  // Conflicted accelerator claims across active configured types fail closed.
  const counts = new Map();
  for (const entry of entries) {
    if (!entry.hidden && entry.accelerator) {
      counts.set(entry.accelerator, (counts.get(entry.accelerator) || 0) + 1);
    }
  }
  for (const entry of entries) {
    if (entry.accelerator && (counts.get(entry.accelerator) || 0) > 1) {
      entry.accelerator = null;
    }
  }
  return entries;
}

// Join `report.configured_themes` with `report.themes` (`hidden`,
// `accelerator`) and optional folded journal prefs, failing closed on invalid,
// hidden, reserved-clock, or duplicated accelerator claims. Returns `null`
// when no configured vocabulary is present.
function pomodoroThemeSanitizeConfiguredEntries(report, journalPrefs) {
  if (Array.isArray(report)) {
    return pomodoroThemeSanitizeConfiguredList(report);
  }
  if (
    !report ||
    typeof report !== "object" ||
    !Array.isArray(report.configured_themes) ||
    report.configured_themes.length === 0
  ) {
    return null;
  }
  const themeByKey = new Map();
  for (const theme of Array.isArray(report.themes) ? report.themes : []) {
    if (!theme || typeof theme !== "object") {
      continue;
    }
    const key = pomodoroThemeNormalizeKey(theme.key || theme.name || "");
    if (key && !themeByKey.has(key)) {
      themeByKey.set(key, theme);
    }
  }
  const prefs =
    journalPrefs &&
    typeof journalPrefs === "object" &&
    !Array.isArray(journalPrefs)
      ? journalPrefs
      : null;
  const joined = [];
  for (const configuredTheme of report.configured_themes) {
    if (!configuredTheme || typeof configuredTheme !== "object") {
      continue;
    }
    const name =
      typeof configuredTheme.name === "string" ? configuredTheme.name : "";
    if (!name.trim()) {
      continue;
    }
    const keySource =
      typeof configuredTheme.key === "string" && configuredTheme.key.trim()
        ? configuredTheme.key
        : name;
    const key = pomodoroThemeNormalizeKey(keySource);
    if (!key) {
      continue;
    }
    const themeRow = themeByKey.get(key) || null;
    const pref =
      prefs && Object.prototype.hasOwnProperty.call(prefs, key)
        ? prefs[key]
        : null;
    const hidden = Boolean(
      (themeRow && themeRow.hidden === true) || (pref && pref.hidden === true),
    );
    const accelerator =
      themeRow && typeof themeRow.accelerator === "string"
        ? themeRow.accelerator
        : typeof configuredTheme.accelerator === "string"
          ? configuredTheme.accelerator
          : null;
    joined.push({ name, key, hidden, accelerator });
  }
  return pomodoroThemeSanitizeConfiguredList(joined);
}

function pomodoroThemeNameHasPrefix(entry, query) {
  const querySlug = pomodoroThemeSelectorSlug(query);
  const queryKey = pomodoroThemeNormalizeKey(query);
  return (
    (Boolean(querySlug) &&
      pomodoroThemeSelectorSlug(entry.name).startsWith(querySlug)) ||
    (Boolean(queryKey) &&
      pomodoroThemeNormalizeKey(entry.key).startsWith(queryKey))
  );
}

function pomodoroThemeClaimedByOther(entries, target, prefix) {
  if (typeof prefix !== "string" || !/^[a-zA-Z]$/.test(prefix)) {
    return false;
  }
  const letter = pomodoroThemeAsciiLower(prefix);
  return entries.some(
    (candidate) =>
      !candidate.hidden &&
      candidate.key !== target.key &&
      candidate.accelerator === letter,
  );
}

function pomodoroThemeUniqueType(entries, query) {
  if (
    !query ||
    query.includes("+") ||
    !pomodoroThemeSelectorSlug(query) ||
    !pomodoroThemeNormalizeKey(query)
  ) {
    return null;
  }
  const matches = entries.filter((candidate) =>
    pomodoroThemeNameHasPrefix(candidate, query),
  );
  if (matches.length !== 1) {
    return null;
  }
  return matches[0].hidden ? null : matches[0];
}

// Mirror of Rust `configured_type_accelerator(target, configured)`.
function pomodoroThemeRowAccelerator(target, configured) {
  const entries = pomodoroThemeSanitizeConfiguredEntries(configured);
  if (!entries || !target) {
    return null;
  }
  const targetKey = pomodoroThemeNormalizeKey(
    typeof target === "string"
      ? target
      : target.key || target.name || "",
  );
  if (!targetKey) {
    return null;
  }
  const entry = entries.find((candidate) => candidate.key === targetKey);
  if (!entry || entry.hidden) {
    return null;
  }
  if (entry.accelerator) {
    return entry.accelerator;
  }
  let prefix = "";
  for (const ch of pomodoroThemeSelectorSlug(entry.name)) {
    prefix += ch;
    const unique = pomodoroThemeUniqueType(entries, prefix);
    if (
      unique &&
      unique.key === entry.key &&
      !pomodoroThemeIsReservedClockPrefix(prefix) &&
      !pomodoroThemeIsReservedAgentTypeName(prefix) &&
      !pomodoroThemeClaimedByOther(entries, entry, prefix)
    ) {
      return prefix;
    }
  }
  return null;
}

// Mirror of Rust `resolve_task_type_expansion(configured, raw_query)`.
function pomodoroThemeResolveExpansion(configured, rawQuery) {
  const entries = pomodoroThemeSanitizeConfiguredEntries(configured);
  if (!entries || typeof rawQuery !== "string" || rawQuery.length === 0) {
    return null;
  }
  const stripped = rawQuery.startsWith("#") ? rawQuery.slice(1) : rawQuery;
  if (!stripped || /[+\s"\u201C\u201D\\]/.test(stripped)) {
    return null;
  }
  const query = pomodoroThemeAsciiLower(stripped);
  if (!pomodoroThemeSelectorSlug(query) || !pomodoroThemeNormalizeKey(query)) {
    return null;
  }
  if (query.length === 1 && /^[a-z]$/.test(query)) {
    if (
      pomodoroThemeIsReservedClockPrefix(query) ||
      pomodoroThemeIsReservedAgentTypeName(query)
    ) {
      return null;
    }
    const claimed = entries.find(
      (candidate) => !candidate.hidden && candidate.accelerator === query,
    );
    if (claimed) {
      return {
        key: claimed.key,
        name: claimed.name,
        kind: "claimed",
        accelerator: claimed.accelerator,
      };
    }
  }
  if (
    pomodoroThemeIsReservedClockPrefix(query) ||
    pomodoroThemeIsReservedAgentTypeName(query)
  ) {
    return null;
  }
  const target = pomodoroThemeUniqueType(entries, query);
  if (!target || pomodoroThemeClaimedByOther(entries, target, query)) {
    return null;
  }
  return {
    key: target.key,
    name: target.name,
    kind: "prefix",
    accelerator: pomodoroThemeRowAccelerator(target, entries),
  };
}

// Key -> `{ key, name, accelerator, claimed }` map for active configured types
// (empty map when unconfigured).
function pomodoroThemeTypeAccelerators(configured) {
  const entries = pomodoroThemeSanitizeConfiguredEntries(configured);
  const map = {};
  if (!entries) {
    return map;
  }
  for (const entry of entries) {
    if (entry.hidden || entry.key === "__proto__") {
      continue;
    }
    const accelerator = pomodoroThemeRowAccelerator(entry, entries);
    const claimed = Boolean(
      entry.accelerator && accelerator === entry.accelerator,
    );
    map[entry.key] = {
      key: entry.key,
      name: entry.name,
      accelerator,
      claimed,
    };
  }
  return map;
}

// Mirror of Swift `completionAcceleratorRange` / Rust `accelerator_char_range`.
function pomodoroThemeAcceleratorRange(text, accelerator) {
  if (
    typeof text !== "string" ||
    typeof accelerator !== "string" ||
    !text ||
    !accelerator
  ) {
    return null;
  }
  const textChars = Array.from(text);
  const accChars = Array.from(accelerator);
  const accLen = accChars.length;
  if (accLen === 0 || textChars.length < accLen) {
    return null;
  }
  const charsEqual = (left, right) =>
    pomodoroThemeAsciiLower(left).toLowerCase() ===
    pomodoroThemeAsciiLower(right).toLowerCase();
  let prefixMatches = true;
  for (let index = 0; index < accLen; index += 1) {
    if (!charsEqual(textChars[index], accChars[index])) {
      prefixMatches = false;
      break;
    }
  }
  if (prefixMatches) {
    return { start: 0, end: accLen };
  }
  if (accLen === 1) {
    for (let index = 0; index < textChars.length; index += 1) {
      if (charsEqual(textChars[index], accChars[0])) {
        return { start: index, end: index + 1 };
      }
    }
  }
  return null;
}

class BobLedgerToolsPomodoroThemeExpansionMixin {
  themesPersistedStore() {
    if (!(this.pomodoroThemesPersisted instanceof Object)) {
      this.pomodoroThemesPersisted = null;
    }
    return this.pomodoroThemesPersisted;
  }

  // Restore the last-good report from plugin data, or null. Unknown
  // `schema_version` or invalid shapes are ignored so newer bob builds
  // never poison restore. Never throws.
  async pomodoroThemesRestorePersisted() {
    try {
      const stored =
        typeof this.loadLedgerToolsPluginData === "function"
          ? await this.loadLedgerToolsPluginData()
          : typeof this.loadData === "function"
            ? await this.loadData()
            : null;
      const saved =
        stored && typeof stored === "object"
          ? stored[POMODORO_THEMES_PLUGIN_DATA_KEY]
          : null;
      const rawReport =
        saved && typeof saved === "object" ? saved.report : null;
      const sanitized = pomodoroThemesSanitizeReport(rawReport, "");
      if (!sanitized || !sanitized.ok) {
        return null;
      }
      const fetchedAt =
        saved && Number.isFinite(Number(saved.fetchedAt))
          ? Number(saved.fetchedAt)
          : null;
      return { report: sanitized.report, fetchedAt };
    } catch (error) {
      return null;
    }
  }

  // Best-effort persistence of the last-good report under `pomodoroThemes`.
  // Never throws and never fails a fetch.
  async pomodoroThemesPersistReport(report, fetchedAt) {
    try {
      const payload = { report, fetchedAt };
      if (typeof this.saveLedgerToolsPluginDataPatch === "function") {
        await this.saveLedgerToolsPluginDataPatch({
          [POMODORO_THEMES_PLUGIN_DATA_KEY]: payload,
        });
        return;
      }
      if (typeof this.saveData === "function") {
        let current = {};
        try {
          if (typeof this.loadData === "function") {
            const value = await this.loadData();
            if (value && typeof value === "object" && !Array.isArray(value)) {
              current = value;
            }
          }
        } catch (error) {
          // A missing or unreadable store starts from empty.
        }
        await this.saveData({
          ...current,
          [POMODORO_THEMES_PLUGIN_DATA_KEY]: payload,
        });
      }
    } catch (error) {
      // Persistence is best-effort.
    }
  }

  pomodoroThemesWarmPersisted() {
    if (this.themesCacheStore() || this.themesPersistedStore()) {
      return Promise.resolve(this.themesPersistedStore());
    }
    if (this.pomodoroThemesRestoreFlight) {
      return this.pomodoroThemesRestoreFlight;
    }
    this.pomodoroThemesRestoreAttempted = true;
    const flight = this.pomodoroThemesRestorePersisted()
      .then((restored) => {
        try {
          if (restored && !this.themesCacheStore()) {
            const hadPersisted = Boolean(this.themesPersistedStore());
            this.pomodoroThemesPersisted = restored;
            if (!hadPersisted) {
              this.themesNotifyChanged("persisted");
            }
          }
        } catch (error) {
          // Background restore never breaks callers.
        }
        return restored;
      })
      .catch(() => null)
      .finally(() => {
        if (this.pomodoroThemesRestoreFlight === flight) {
          this.pomodoroThemesRestoreFlight = null;
        }
      });
    this.pomodoroThemesRestoreFlight = flight;
    return flight;
  }

  apiThemesTypeAccelerators() {
    try {
      const report = this.apiThemesSnapshot();
      const prefs = this.pomodoroThemesJournalPrefs();
      const configured = pomodoroThemeSanitizeConfiguredEntries(report, prefs);
      return pomodoroThemeTypeAccelerators(configured);
    } catch (error) {
      return {};
    }
  }

  apiThemesResolveTypeExpansion(query) {
    try {
      const report = this.apiThemesSnapshot();
      const prefs = this.pomodoroThemesJournalPrefs();
      const configured = pomodoroThemeSanitizeConfiguredEntries(report, prefs);
      return pomodoroThemeResolveExpansion(configured, query);
    } catch (error) {
      return null;
    }
  }
}
