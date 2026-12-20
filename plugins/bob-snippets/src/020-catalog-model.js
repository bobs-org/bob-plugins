function snippetsIsFiniteNonNegativeInt(value) {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && Number.isFinite(value);
}

function snippetsUtf16Units(text) {
  const units = [];
  const value = String(text || "");
  for (let i = 0; i < value.length; i += 1) {
    units.push(value.charCodeAt(i));
  }
  return units;
}

function snippetsSplitsSurrogatePair(units, offset) {
  if (offset <= 0 || offset >= units.length) return false;
  const before = units[offset - 1];
  const after = units[offset];
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff;
}

function snippetsCatalogError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function snippetsNormalizeEntry(raw) {
  if (!raw || typeof raw !== "object") {
    throw snippetsCatalogError("invalid_entry", "Snipstop export entry must be an object");
  }
  const trigger = raw.trigger;
  if (typeof trigger !== "string" || trigger.length === 0) {
    throw snippetsCatalogError("empty_trigger", "Snipstop export contains an empty trigger");
  }
  const canonical = typeof raw.canonical === "string" ? raw.canonical : trigger;
  const match = raw.match === "suffix" ? "suffix" : raw.match === "word" ? "word" : null;
  if (!match) {
    throw snippetsCatalogError("invalid_match", "Snipstop entry " + trigger + " has an invalid match mode");
  }
  if (typeof raw.text !== "string") {
    throw snippetsCatalogError("invalid_text", "Snipstop entry " + trigger + " is missing text");
  }
  if (raw.text.includes("\r")) {
    throw snippetsCatalogError("crlf", "Snipstop entry " + trigger + " contains a carriage return");
  }
  const stops = Array.isArray(raw.stops_utf16) ? raw.stops_utf16 : [];
  const exit = raw.exit_utf16;
  if (!snippetsIsFiniteNonNegativeInt(exit)) {
    throw snippetsCatalogError("invalid_exit", "Snipstop entry " + trigger + " has an invalid exit_utf16");
  }
  const normalizedStops = [];
  for (const stop of stops) {
    if (!stop || typeof stop !== "object") {
      throw snippetsCatalogError("invalid_stop", "Snipstop entry " + trigger + " has a malformed stop");
    }
    if (
      !snippetsIsFiniteNonNegativeInt(stop.index) ||
      !snippetsIsFiniteNonNegativeInt(stop.location) ||
      !snippetsIsFiniteNonNegativeInt(stop.length)
    ) {
      throw snippetsCatalogError(
        "negative_stop",
        "Snipstop entry " + trigger + " has a negative stop range",
      );
    }
    normalizedStops.push({
      index: stop.index,
      location: stop.location,
      length: stop.length,
    });
  }
  return {
    trigger,
    canonical,
    match,
    text: raw.text,
    stops_utf16: normalizedStops,
    exit_utf16: exit,
    direct_tab: raw.direct_tab === true,
    description: typeof raw.description === "string" ? raw.description : null,
  };
}

function snippetsValidateEntryBounds(entry) {
  const units = snippetsUtf16Units(entry.text);
  const count = units.length;
  if (entry.exit_utf16 > count) {
    throw snippetsCatalogError(
      "exit_oob",
      "Snipstop entry " + entry.trigger + " has an out-of-bounds exit",
    );
  }
  if (snippetsSplitsSurrogatePair(units, entry.exit_utf16)) {
    throw snippetsCatalogError(
      "surrogate",
      "Snipstop entry " + entry.trigger + " splits a UTF-16 surrogate pair",
    );
  }
  for (const stop of entry.stops_utf16) {
    if (stop.location + stop.length > count) {
      throw snippetsCatalogError(
        "stop_oob",
        "Snipstop entry " + entry.trigger + " has an out-of-bounds stop",
      );
    }
    if (snippetsSplitsSurrogatePair(units, stop.location)) {
      throw snippetsCatalogError(
        "surrogate",
        "Snipstop entry " + entry.trigger + " splits a UTF-16 surrogate pair",
      );
    }
    if (snippetsSplitsSurrogatePair(units, stop.location + stop.length)) {
      throw snippetsCatalogError(
        "surrogate",
        "Snipstop entry " + entry.trigger + " splits a UTF-16 surrogate pair",
      );
    }
  }
  const indices = entry.stops_utf16.map((stop) => stop.index);
  const zeroCount = indices.filter((index) => index === 0).length;
  if (zeroCount > 1) {
    throw snippetsCatalogError(
      "stop_order",
      "Snipstop entry " + entry.trigger + " repeats index 0",
    );
  }
  if (zeroCount === 1 && indices[indices.length - 1] !== 0) {
    throw snippetsCatalogError(
      "stop_order",
      "Snipstop entry " + entry.trigger + " must keep index 0 last",
    );
  }
}

function snippetsEntryIsQuarantined(entry) {
  return SNIPPETS_QUARANTINE_RE.test(entry.text);
}

function snippetsBuildCanonicalRows(entries) {
  const grouped = new Map();
  for (const entry of entries) {
    const key = entry.canonical;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(entry);
  }
  const rows = [];
  for (const [canonical, spellings] of grouped) {
    const sorted = spellings.slice().sort((left, right) => {
      if (left.trigger < right.trigger) return -1;
      if (left.trigger > right.trigger) return 1;
      return 0;
    });
    const canonicalEntry = sorted.find((entry) => entry.trigger === canonical) || sorted[0];
    const others = sorted.filter((entry) => entry.trigger !== canonicalEntry.trigger);
    const capitalized = others.find((entry) => {
      const first = entry.trigger.charAt(0);
      return entry.trigger.toLowerCase() === canonical.toLowerCase() &&
        first !== first.toLowerCase();
    }) || null;
    rows.push({
      entry: canonicalEntry,
      aliases: others,
      capitalizedTrigger: capitalized ? capitalized.trigger : null,
      capitalizedText: capitalized ? capitalized.text : null,
      capitalizedEntry: capitalized,
      match: null,
    });
  }
  return rows;
}

function snippetsFreezeSnapshot(snapshot) {
  if (Array.isArray(snapshot.entries)) {
    for (const entry of snapshot.entries) Object.freeze(entry);
    Object.freeze(snapshot.entries);
  }
  if (Array.isArray(snapshot.suffixEntries)) {
    Object.freeze(snapshot.suffixEntries);
  }
  if (Array.isArray(snapshot.canonicalRows)) {
    for (const row of snapshot.canonicalRows) Object.freeze(row);
    Object.freeze(snapshot.canonicalRows);
  }
  return Object.freeze(snapshot);
}

function snippetsBuildSnapshot(entries, options = {}) {
  const wordMap = new Map();
  const suffixEntries = [];
  let maxTriggerLen = 0;
  for (const entry of entries) {
    maxTriggerLen = Math.max(maxTriggerLen, entry.trigger.length);
    if (entry.match === "word") {
      wordMap.set(entry.trigger, entry);
    } else if (entry.match === "suffix") {
      suffixEntries.push(entry);
    }
  }
  suffixEntries.sort((left, right) => {
    if (right.trigger.length !== left.trigger.length) {
      return right.trigger.length - left.trigger.length;
    }
    if (left.trigger < right.trigger) return -1;
    if (left.trigger > right.trigger) return 1;
    return 0;
  });
  return snippetsFreezeSnapshot({
    entries,
    wordMap,
    suffixEntries,
    maxTriggerLen,
    canonicalRows: snippetsBuildCanonicalRows(entries),
    revision: typeof options.revision === "string" ? options.revision : "",
    tabMode: typeof options.tabMode === "string" ? options.tabMode : "all",
    profile: typeof options.profile === "string" ? options.profile : "obsidian",
    source: options.source || "cli",
    requiresProject: options.requiresProject || null,
    skippedCount: Number.isInteger(options.skippedCount) ? options.skippedCount : 0,
  });
}

function snippetsParseExportDocument(document, scope = "obsidian") {
  if (!document || typeof document !== "object") {
    throw snippetsCatalogError("invalid_document", "Snipstop export is not an object");
  }
  if (document.schema_version !== 1) {
    throw snippetsCatalogError(
      "schema_version",
      "Unsupported snipstop export schema: expected 1",
    );
  }
  if (document.profile !== scope || !["obsidian", "sase"].includes(scope)) {
    throw snippetsCatalogError(
      "profile",
      "Unsupported snipstop export profile: expected " + scope,
    );
  }
  if (typeof document.revision !== "string") {
    throw snippetsCatalogError("revision", "Snipstop export is missing a revision string");
  }
  if (!Array.isArray(document.entries)) {
    throw snippetsCatalogError("entries", "Snipstop export is missing an entries array");
  }
  const seen = new Set();
  const kept = [];
  const pending = [];
  let skippedCount = 0;
  for (const raw of document.entries) {
    const entry = snippetsNormalizeEntry(raw);
    if (seen.has(entry.trigger)) {
      throw snippetsCatalogError(
        "duplicate_trigger",
        "Snipstop export contains a duplicate trigger",
      );
    }
    seen.add(entry.trigger);
    snippetsValidateEntryBounds(entry);
    if (snippetsEntryIsQuarantined(entry)) {
      // Keep only pure project templates available for late binding. Neither
      // normal lookup nor the picker may ever see unresolved placeholders.
      if (scope === "sase" && entry.text.includes("#{project}") &&
          !SNIPPETS_QUARANTINE_RE.test(entry.text.replaceAll("#{project}", ""))) {
        pending.push(entry);
      }
      skippedCount += 1;
      continue;
    }
    kept.push(entry);
  }
  return snippetsBuildSnapshot(kept, {
    revision: document.revision,
    tabMode: typeof document.tab_mode === "string" ? document.tab_mode : "all",
    profile: document.profile,
    source: "cli",
    skippedCount,
    requiresProject: pending.length ? snippetsBuildSnapshot(pending, {
      profile: scope, tabMode: document.tab_mode,
    }) : null,
  });
}

function snippetsBuildFallbackSnapshot(profile = "obsidian") {
  const entry = {
    trigger: "--",
    canonical: "--",
    match: "suffix",
    text: "—",
    stops_utf16: [],
    exit_utf16: 1,
    direct_tab: true,
    description: null,
  };
  return snippetsBuildSnapshot([entry], {
    revision: "fallback",
    tabMode: "all",
    profile,
    source: "fallback",
    skippedCount: 0,
  });
}

function snippetsBuildEmptySnapshot() {
  return snippetsBuildSnapshot([], {
    revision: "",
    tabMode: "all",
    profile: "obsidian",
    source: "empty",
    skippedCount: 0,
  });
}

function snippetsPickerTierForRow(row, foldedQuery) {
  const triggers = [row.entry, ...row.aliases].map((entry) => entry.trigger.toLowerCase());
  if (triggers.includes(foldedQuery)) return "exact";
  if (triggers.some((trigger) => trigger.startsWith(foldedQuery))) return "prefix";
  const haystacks = [row.entry, ...row.aliases].flatMap((entry) => [
    entry.text.toLowerCase(),
    (entry.description || "").toLowerCase(),
  ]);
  if (haystacks.some((haystack) => haystack.includes(foldedQuery))) return "body";
  return null;
}

function snippetsRankPickerRows(canonicalRows, query) {
  const rows = Array.isArray(canonicalRows) ? canonicalRows : [];
  const folded = String(query || "").toLowerCase();
  if (!folded) {
    return rows
      .slice()
      .sort((left, right) => {
        if (left.entry.canonical < right.entry.canonical) return -1;
        if (left.entry.canonical > right.entry.canonical) return 1;
        return 0;
      })
      .map((row) => Object.assign({}, row, { match: null }));
  }
  const exact = [];
  const prefix = [];
  const body = [];
  for (const row of rows) {
    const tier = snippetsPickerTierForRow(row, folded);
    if (tier === "exact") exact.push(row);
    else if (tier === "prefix") prefix.push(row);
    else if (tier === "body") body.push(row);
  }
  const ranked = [];
  for (const [tier, group] of [["exact", exact], ["prefix", prefix], ["body", body]]) {
    const sorted = group.slice().sort((left, right) => {
      if (left.entry.canonical < right.entry.canonical) return -1;
      if (left.entry.canonical > right.entry.canonical) return 1;
      return 0;
    });
    for (const row of sorted) {
      ranked.push(Object.assign({}, row, { match: tier }));
    }
  }
  return ranked;
}

function snippetsQueryStartsUppercase(query) {
  const first = String(query || "").charAt(0);
  return first !== "" && first !== first.toLowerCase();
}

function snippetsDisplayEntry(row, query, options = {}) {
  if (!row) return null;
  const force = options && options.forceCapitalized;
  if ((force || snippetsQueryStartsUppercase(query)) && row.capitalizedEntry) {
    return row.capitalizedEntry;
  }
  return row.entry;
}
