function emptyDeferredPomodoroLinkCleanup(content, unresolvedCount = 0) {
  return Object.freeze({
    content,
    changed: false,
    removedBulletCount: 0,
    removedLinkCount: 0,
    removedTargets: Object.freeze([]),
    removedLineRanges: Object.freeze([]),
    removedEntryCount: 0,
    touchedEntryLines: Object.freeze([]),
    unresolvedCount,
    snoozedChanged: false,
    removedSnoozedIdentities: Object.freeze([]),
    removedSnoozedLineRanges: Object.freeze([]),
    snoozedSectionRemoved: false,
  });
}

// Resolve `{ path, blockId }` deferred-pomodoro targets from task line
// numbers. A line without a trailing block id cannot be linked.
function deferredPomodoroTargetsFromLines(sourcePath, lines, lineNumbers) {
  const path = normalizeVaultRelativePath(sourcePath);
  const targets = [];
  for (const lineNumber of Array.isArray(lineNumbers) ? lineNumbers : []) {
    const blockId = getTrailingBlockId(String((lines || [])[lineNumber] || ""));
    if (blockId) targets.push(Object.freeze({ path, blockId }));
  }
  return Object.freeze(targets);
}

// Return replacement text only for a dedicated link bullet with authored
// child list items; other consumed bullets retain the ordinary cleanup path.
function deferredPomodoroPreservedNoteReplacement(
  lines,
  lineMatches,
  block,
  targets,
  keepNotes,
) {
  if (keepNotes !== true) return null;
  const parentIndent = getBulletIndentWidth(lineMatches[0].lineText);
  let hasChildNotes = false;
  for (
    let childLine = block.startLine;
    childLine < block.endLineExclusive;
    childLine += 1
  ) {
    const text = String(lines[childLine] || "");
    if (
      text.trim() &&
      getBulletIndentWidth(text) > parentIndent
    ) {
      hasChildNotes = true;
      break;
    }
  }
  if (!hasChildNotes) return null;
  const displayText = (match) => {
    const target = targets.find((entry) =>
      `${normalizeVaultRelativePath(entry.path)}\x00${entry.blockId}` ===
      match.targetKey,
    );
    return String((target && target.displayText) || "").trim();
  };
  const names = [...new Set(lineMatches.map(displayText).filter(Boolean))];
  const prefix = (PROJECT_LIST_ITEM_RE.exec(lineMatches[0].lineText) || [""])[0];
  const fallback = `^${lineMatches[0].occurrence.blockId}`;
  return `${prefix}${names.length ? names.join(" · ") : fallback}`;
}

function cancelPomodoroTargetsWithDisplayText(
  sourcePath,
  sourceContent,
  cancelled,
) {
  const path = normalizeVaultRelativePath(sourcePath);
  const lines = splitMarkdownContent(String(sourceContent || "")).lines;
  return (Array.isArray(cancelled) ? cancelled : []).flatMap((entry) => {
    const blockId = normalizeBulletPropertyValue(entry && entry.blockId);
    if (!path || !blockId) return [];
    const lineNumber = Math.floor(numericOrDefault(entry.originalLine, -1));
    const rawLine = lineNumber >= 0 ? String(lines[lineNumber] || "") : "";
    const displayText = cleanTaskDisplayText(rawLine) || blockId;
    return [Object.freeze({ path, blockId, displayText })];
  });
}

function removePomodoroLinkTokenForCancel(line, start, end) {
  const prefix = line.slice(0, start);
  const suffix = line.slice(end);
  const marker = (PROJECT_LIST_ITEM_RE.exec(line) || [""])[0];
  const firstToken = prefix.slice(marker.length).trim() === "";

  const dropLeadingSeparator = (value) => {
    const trimmed = value.replace(/^[ \t]*/, "");
    if (!trimmed.startsWith(",") && !trimmed.startsWith("·")) {
      return { value, removed: false };
    }
    return {
      value: trimmed.slice(1).replace(/^[ \t]*/, ""),
      removed: true,
    };
  };

  if (firstToken) {
    return prefix + dropLeadingSeparator(suffix).value.replace(/^[ \t]*/, "");
  }
  if (suffix.trim() === "") {
    let body = prefix.slice(marker.length).replace(/[ \t]*$/, "");
    if (body.endsWith(",") || body.endsWith("·")) {
      body = body.slice(0, -1).replace(/[ \t]*$/, "");
    }
    return prefix.slice(0, marker.length) + body;
  }

  const following = dropLeadingSeparator(suffix);
  if (following.removed) return prefix + following.value;

  const leftSpace = /[ \t]$/.test(prefix);
  const rightSpace = /^[ \t]/.test(suffix);
  if (leftSpace && rightSpace) {
    return `${prefix.replace(/[ \t]*$/, "")} ${suffix.replace(/^[ \t]*/, "")}`;
  }
  if (leftSpace) return prefix.replace(/[ \t]*$/, "") + suffix;
  if (rightSpace) return prefix + suffix.replace(/^[ \t]*/, "");
  return prefix + suffix;
}

function removePomodoroLinkToken(line, match, cancelKeepsNotes) {
  const start = match.occurrence.start;
  const end = match.occurrence.end;
  return cancelKeepsNotes === true
    ? removePomodoroLinkTokenForCancel(line, start, end)
    : line.slice(0, start) + line.slice(end);
}

function deferredPomodoroPreservedNoteLineEdits(noteLines, lines, lineStarts) {
  return [...noteLines].map(([line, replacement]) => ({
    start: lineStarts[line],
    end: lineStarts[line] + String(lines[line] || "").length,
    replacement,
  }));
}

async function agreeNavigationPomodoroCleanup(app, dailyPath, cleanup) {
  return await agreeDeferredPomodoroLinkCleanup(
    getNavigationPomodoroThemesApi(app),
    dailyPath,
    cleanup,
  );
}

// Map surviving entry offsets through the cleanup's original-offset edits.
function deferredPomodoroCleanupTouchedEntryLines(offsets, edits, content) {
  return [...new Set((Array.isArray(offsets) ? offsets : []).map((offset) => {
    let nextOffset = offset;
    for (const edit of Array.isArray(edits) ? edits : []) {
      if (edit.end <= offset) {
        nextOffset += edit.replacement.length - (edit.end - edit.start);
      }
    }
    const lineBreaks = String(content || "")
      .slice(0, Math.max(0, nextOffset))
      .match(/\r\n|\n|\r/g);
    return (lineBreaks ? lineBreaks.length : 0) + 1;
  }))].sort((left, right) => left - right);
}

// Agree only surviving open entries changed by a deferred link cleanup.
async function agreeDeferredPomodoroLinkCleanup(api, dailyPath, cleanup) {
  if (
    !cleanup || cleanup.changed !== true || cleanup.agreementApplied === true ||
    !Array.isArray(cleanup.touchedEntryLines) || cleanup.touchedEntryLines.length === 0 ||
    !api || typeof api.agreeLedgerEntries !== "function" ||
    !navigationPomodoroThemeAvailable(api)
  ) return cleanup;
  try {
    const outcome = await api.agreeLedgerEntries({
      content: cleanup.content,
      path: normalizeVaultRelativePath(dailyPath),
      entryLines: cleanup.touchedEntryLines,
    });
    if (!outcome || typeof outcome.content !== "string") return cleanup;
    if (Array.isArray(outcome.unrepaired) && outcome.unrepaired.some(
      (item) => item && item.code === "unknown_link",
    )) return cleanup;
    return Object.freeze({ ...cleanup, content: outcome.content, changed: true, agreementApplied: true });
  } catch (_error) {
    return cleanup;
  }
}
