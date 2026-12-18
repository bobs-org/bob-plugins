// Pure Task Card Type-stage expansion helpers: identity ranker, shadow-literal
// state machine, accelerator/query highlight composition, and batch live-link
// consequence copy. Never writes, never spawns, never touches the DOM except
// through the caller's element helpers in appendHighlightedWithAccelerator.

function taskCardThemeStripLeadingHash(value) {
  const text = String(value == null ? "" : value);
  return text.startsWith("#") ? text.slice(1) : text;
}

function taskCardThemeEffectiveQuery(rawQuery) {
  return taskCardThemeStripLeadingHash(String(rawQuery || "").trim()).toLowerCase();
}

function createTaskCardThemeExpansionState() {
  return { armed: null, suppressedLiteral: null };
}

function taskCardThemeAccEntry(accMap, themeKey) {
  if (!accMap || typeof accMap !== "object" || themeKey == null) {
    return null;
  }
  const direct = accMap[themeKey];
  if (direct && typeof direct === "object") {
    return direct;
  }
  const normalized = taskCardThemeNormalizeKey(themeKey);
  if (!normalized || normalized === String(themeKey)) {
    return null;
  }
  const fallback = accMap[normalized];
  return fallback && typeof fallback === "object" ? fallback : null;
}

function rankTaskCardThemeItems(items, rawQuery, options = {}) {
  const list = Array.isArray(items) ? items : [];
  const trimmed = String(rawQuery == null ? "" : rawQuery).trim();
  if (!trimmed) {
    return list.slice();
  }
  const q = taskCardThemeEffectiveQuery(trimmed);
  if (!q) {
    return list.slice();
  }
  const accMap = options && typeof options.accMap === "object" && options.accMap
    ? options.accMap
    : {};
  const ranked = [];
  for (let index = 0; index < list.length; index += 1) {
    const item = list[index];
    if (!item) {
      continue;
    }
    const themeKey = String(item.themeKey || "");
    const key = taskCardThemeNormalizeKey(themeKey);
    const slug = navigationPomodoroThemeSlug(item.themeName || item.title || "");
    const acc = taskCardThemeAccEntry(accMap, themeKey) || taskCardThemeAccEntry(accMap, key);
    let tier = -1;
    if (item.themeKind === "new") {
      // Mint rows stay last even when their key equals the typed query, so
      // "bui" still ranks BUILD (prefix) above a New type named BUI.
      tier = 5;
    } else if (acc && acc.claimed === true && String(acc.accelerator || "") === q) {
      tier = 0;
    } else if (key === q || slug === q) {
      tier = 1;
    } else if ((key && key.startsWith(q)) || (slug && slug.startsWith(q))) {
      tier = 2;
    } else if (item.themeKind === "default") {
      if ("default".startsWith(q) || "use default".startsWith(q)) {
        tier = 3;
      }
    } else if ((key && key.includes(q)) || (slug && slug.includes(q))) {
      tier = 4;
    }
    if (tier < 0) {
      continue;
    }
    ranked.push({ item, tier, index });
  }
  ranked.sort((left, right) => left.tier - right.tier || left.index - right.index);
  return ranked.map((entry) => entry.item);
}

function taskCardThemeLivePrintableKey(event, inputEl) {
  if (!event || !inputEl) {
    return null;
  }
  if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) {
    return null;
  }
  if (event.isComposing === true || event.keyCode === 229 || event.repeat === true) {
    return null;
  }
  if (event.target !== inputEl) {
    return null;
  }
  if (typeof event.key !== "string" || event.key.length !== 1) {
    return null;
  }
  const value = String(inputEl.value || "");
  const start = inputEl.selectionStart;
  const end = inputEl.selectionEnd;
  if (typeof start === "number" && typeof end === "number") {
    if (start !== end || start !== value.length) {
      return null;
    }
  }
  return event.key;
}

function taskCardThemeVisibleKeySet(items) {
  const keys = new Set();
  if (!Array.isArray(items)) {
    return keys;
  }
  for (const item of items) {
    if (item && item.themeKey) {
      keys.add(item.themeKey);
    }
  }
  return keys;
}

function taskCardThemeArmedRecord(target, literal, peelLiteral) {
  return {
    targetKey: target.key,
    targetName: target.name,
    literal,
    peelLiteral,
    accelerator: target.accelerator || null,
  };
}

function taskCardThemeExpansionLiveKey(state, params) {
  const current = state && typeof state === "object"
    ? { armed: state.armed || null, suppressedLiteral: state.suppressedLiteral == null ? null : state.suppressedLiteral }
    : createTaskCardThemeExpansionState();
  const ch = params && typeof params.ch === "string" ? params.ch : "";
  const resolve = params && typeof params.resolve === "function" ? params.resolve : () => null;
  const visibleKeys = params && params.visibleKeys instanceof Set
    ? params.visibleKeys
    : taskCardThemeVisibleKeySet(params && params.items);
  if (!ch) {
    return { state: current, action: "none", inputValue: null, target: null };
  }
  if (current.armed) {
    const nextLiteral = String(current.armed.literal || "") + ch;
    let target = null;
    try {
      target = resolve(nextLiteral);
    } catch (_error) {
      target = null;
    }
    if (target && target.key === current.armed.targetKey) {
      current.armed = {
        ...current.armed,
        literal: nextLiteral,
      };
      return {
        state: current,
        action: "absorb",
        inputValue: current.armed.targetName,
        target,
      };
    }
    if (target && visibleKeys.has(target.key)) {
      current.armed = taskCardThemeArmedRecord(target, nextLiteral, current.armed.literal);
      current.suppressedLiteral = null;
      return { state: current, action: "redirect", inputValue: target.name, target };
    }
    current.armed = null;
    current.suppressedLiteral = nextLiteral;
    return { state: current, action: "disarm", inputValue: nextLiteral, target: null };
  }
  const currentValue = params && params.currentValue != null ? String(params.currentValue) : "";
  const nextLiteral = currentValue + ch;
  const cleanLiteral = taskCardThemeStripLeadingHash(nextLiteral);
  if (current.suppressedLiteral !== null && current.suppressedLiteral !== nextLiteral) {
    current.suppressedLiteral = null;
  }
  let target = null;
  try {
    target = resolve(cleanLiteral);
  } catch (_error) {
    target = null;
  }
  if (target && visibleKeys.has(target.key)) {
    current.armed = taskCardThemeArmedRecord(
      target,
      cleanLiteral,
      cleanLiteral.slice(0, Math.max(0, cleanLiteral.length - 1)),
    );
    current.suppressedLiteral = null;
    return { state: current, action: "arm", inputValue: target.name, target };
  }
  return { state: current, action: "none", inputValue: null, target: null };
}

function taskCardThemeExpansionPeel(state) {
  const current = state && typeof state === "object"
    ? { armed: state.armed || null, suppressedLiteral: state.suppressedLiteral == null ? null : state.suppressedLiteral }
    : createTaskCardThemeExpansionState();
  if (!current.armed) {
    return { state: current, action: "none", inputValue: null };
  }
  const peel = current.armed.peelLiteral == null ? "" : String(current.armed.peelLiteral);
  current.armed = null;
  current.suppressedLiteral = peel;
  return { state: current, action: "peel", inputValue: peel };
}

function taskCardThemeExpansionOnInput(state, value) {
  const current = state && typeof state === "object"
    ? { armed: state.armed || null, suppressedLiteral: state.suppressedLiteral == null ? null : state.suppressedLiteral }
    : createTaskCardThemeExpansionState();
  const nextValue = value == null ? "" : String(value);
  current.armed = null;
  if (current.suppressedLiteral !== null && current.suppressedLiteral !== nextValue) {
    current.suppressedLiteral = null;
  }
  return { state: current, action: "disarm", inputValue: nextValue };
}

function taskCardThemeExpansionRevalidate(state, resolve, visibleKeys) {
  const current = state && typeof state === "object"
    ? { armed: state.armed || null, suppressedLiteral: state.suppressedLiteral == null ? null : state.suppressedLiteral }
    : createTaskCardThemeExpansionState();
  if (!current.armed) {
    return { state: current, action: "none", target: null };
  }
  const keys = visibleKeys instanceof Set ? visibleKeys : new Set();
  let target = null;
  try {
    target = typeof resolve === "function" ? resolve(current.armed.literal) : null;
  } catch (_error) {
    target = null;
  }
  if (target && target.key === current.armed.targetKey && keys.has(target.key)) {
    current.armed = {
      ...current.armed,
      targetName: target.name || current.armed.targetName,
      accelerator: target.accelerator || current.armed.accelerator,
    };
    return { state: current, action: "keep", target };
  }
  const literal = current.armed.literal;
  current.armed = null;
  current.suppressedLiteral = literal;
  return { state: current, action: "disarm", target: null, inputValue: literal };
}

function appendHighlightedWithAccelerator(el, text, query, acceleratorRange) {
  if (!el) {
    return;
  }
  const source = String(text == null ? "" : text);
  if (!source) {
    return;
  }
  const q = String(query == null ? "" : query);
  const flags = [];
  for (let index = 0; index < source.length; index += 1) {
    flags.push({ hl: false, acc: false });
  }
  const accStart = acceleratorRange && Number.isInteger(acceleratorRange.start)
    ? acceleratorRange.start
    : -1;
  const accEnd = acceleratorRange && Number.isInteger(acceleratorRange.end)
    ? acceleratorRange.end
    : -1;
  if (accStart >= 0 && accEnd > accStart) {
    for (let index = accStart; index < accEnd && index < flags.length; index += 1) {
      flags[index].acc = true;
    }
  }
  if (q) {
    const lowerSource = source.toLowerCase();
    const lowerQuery = q.toLowerCase();
    if (lowerQuery) {
      let matchIndex = lowerSource.indexOf(lowerQuery);
      while (matchIndex !== -1) {
        for (let offset = 0; offset < lowerQuery.length; offset += 1) {
          const at = matchIndex + offset;
          if (at < flags.length) {
            flags[at].hl = true;
          }
        }
        matchIndex = lowerSource.indexOf(lowerQuery, matchIndex + lowerQuery.length);
      }
    }
  }
  if (!flags.some((flag) => flag.hl || flag.acc)) {
    el.appendText(source);
    return;
  }
  let index = 0;
  while (index < source.length) {
    if (!flags[index].hl) {
      const acc = flags[index].acc;
      let end = index + 1;
      while (end < source.length && !flags[end].hl && flags[end].acc === acc) {
        end += 1;
      }
      const chunk = source.slice(index, end);
      if (acc) {
        el.createSpan({ cls: "bob-cnp-acc", text: chunk });
      } else {
        el.appendText(chunk);
      }
      index = end;
      continue;
    }
    let end = index + 1;
    while (end < source.length && flags[end].hl) {
      end += 1;
    }
    const hlEl = el.createSpan({ cls: "bob-cnp-hl" });
    let inner = index;
    while (inner < end) {
      const acc = flags[inner].acc;
      let innerEnd = inner + 1;
      while (innerEnd < end && flags[innerEnd].acc === acc) {
        innerEnd += 1;
      }
      const chunk = source.slice(inner, innerEnd);
      if (acc) {
        hlEl.createSpan({ cls: "bob-cnp-acc", text: chunk });
      } else {
        hlEl.appendText(chunk);
      }
      inner = innerEnd;
    }
    index = end;
  }
}

function taskCardTypeInspectLiveLink(edit, built, api, preview, resolveTargetPath) {
  if (!edit || !built) {
    return { hasLiveLink: false, relocates: false };
  }
  const newType = taskCardTypeNewTypeForEdit(edit);
  let found = null;
  try {
    found = taskCardTypeFindLiveLink(
      built.details,
      edit.target && edit.target.identity,
      preview && preview.snapshot && preview.snapshot.dailyPath,
      resolveTargetPath,
    );
  } catch (_error) {
    found = null;
  }
  if (!found || found.multiple === true) {
    return { hasLiveLink: false, relocates: false };
  }
  if (!newType) {
    return { hasLiveLink: true, relocates: false };
  }
  let relocation = null;
  try {
    relocation = api && typeof api.planRelocation === "function"
      ? api.planRelocation({
        entries: built.entries,
        liveLink: found.entryIndex,
        typeKey: newType.key,
        typeName: newType.name,
      })
      : null;
  } catch (_error) {
    relocation = null;
  }
  if (!relocation || relocation.kind === "unchanged") {
    return { hasLiveLink: true, relocates: false };
  }
  return { hasLiveLink: true, relocates: true };
}

function taskCardTypeBatchConsequence(inspections) {
  const list = Array.isArray(inspections) ? inspections : [];
  let relocate = 0;
  let match = 0;
  for (const item of list) {
    if (!item || item.hasLiveLink !== true) {
      continue;
    }
    if (item.relocates === true) {
      relocate += 1;
    } else {
      match += 1;
    }
  }
  if (relocate > 0) {
    return relocate === 1 ? "1 live link relocates" : `${relocate} live links relocate`;
  }
  if (match > 0 && match === list.length) {
    return "all live links already match";
  }
  return "no live links · ledger unchanged";
}

function taskCardThemeRowAriaLabel(item, accMap) {
  if (!item) {
    return "";
  }
  const name = item.themeKind === "default"
    ? "Use default"
    : String(item.themeName || item.title || item.themeKey || "");
  const acc = taskCardThemeAccEntry(accMap, item.themeKey);
  const shortcut = acc && acc.accelerator
    ? `, shortcut ${String(acc.accelerator).toUpperCase()}`
    : "";
  const badge = {
    today: "Today",
    recent: "Recent",
    new: "New type",
    "inherited-unknown": "Not in catalog",
  }[item.themeKind];
  const extra = badge ? `, ${badge}` : "";
  return `${name}${shortcut}${extra}`;
}

function taskCardThemeArmedFooterHints(targetName) {
  const apply = targetName ? `Apply ${targetName}` : "Apply";
  return [
    { keys: ["↵"], label: apply },
    { keys: ["⌫"], label: "Undo expansion" },
    { keys: ["^D"], label: "Use default" },
    { keys: ["esc"], label: "Close without writing" },
  ];
}

function taskCardThemeDefaultFooterHints() {
  return [
    { keys: ["↵"], label: "Apply" },
    { keys: ["^D"], label: "Use default" },
    { keys: ["esc"], label: "Close without writing" },
  ];
}
