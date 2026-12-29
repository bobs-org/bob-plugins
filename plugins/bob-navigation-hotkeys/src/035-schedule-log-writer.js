// The text of one Schedule Log entry without its indentation or list marker.
// New entries put the write stamp and transition in the italic lead; the
// unstamped branch remains for precomputed legacy plans.
function formatScheduleLogEntryText(fields) {
  const { stamp, from, to, reason } = fields || {};
  const emphasis = SCHEDULE_LOG_ENTRY_EMPHASIS;
  const fromText = from ? `${from}${SCHEDULE_LOG_TRANSITION}` : "";
  const transition = `${fromText}${to}`;
  const stampText = stamp === null || stamp === undefined ? "" : String(stamp);
  if (stampText && !isTaskLogStamp(stampText)) return "";
  const lead = stampText
    ? transition ? `${stampText} · ${transition}` : stampText
    : transition;
  if (!lead) return "";
  return `${emphasis}${lead}${emphasis}${SCHEDULE_LOG_SEPARATOR}${reason}`;
}

function formatScheduleLogEntryBullet(indent, marker, fields) {
  return `${indent}${marker} ${formatScheduleLogEntryText(fields)}`;
}

// Plan one Schedule Log insertion. Missing stamps preserve legacy planner
// vectors; supplied stamps must use the strict minute grammar.
function planScheduleLogEntry(content, taskLine, details = {}) {
  const lines = String(content || "").split(/\r?\n/);
  const taskIndex = Math.floor(numericOrDefault(taskLine, Number.NaN));
  const guard = (reason) => Object.freeze({
    valid: false, reason, changed: false, createdParent: false,
    usedFallback: false, insertLine: null, lineTexts: Object.freeze([]),
    lineText: null,
  });
  if (!Number.isFinite(taskIndex) || taskIndex < 0 || taskIndex >= lines.length) {
    return guard("task-out-of-range");
  }
  if (!isBulletLine(String(lines[taskIndex] || ""))) return guard("not-list-item");

  const normalized = normalizeScheduleReasonText(details.reason);
  const fallback = normalizeScheduleReasonText(details.fallbackReason);
  const usedFallback = normalized.empty && !fallback.empty;
  const reasonText = usedFallback ? fallback.reason : normalized.reason;
  if (!reasonText) return guard("empty-reason");

  const hasStamp = Object.prototype.hasOwnProperty.call(details, "stamp");
  const stampText = details.stamp === null || details.stamp === undefined
    ? ""
    : String(details.stamp);
  if (hasStamp && !isTaskLogStamp(stampText)) return guard("invalid-stamp");
  const entryFields = {
    stamp: stampText,
    from: normalizeBulletPropertyValue(details.from),
    to: normalizeBulletPropertyValue(details.to),
    reason: reasonText,
  };
  const existingParent = findScheduleLogParent(lines, taskIndex);
  if (usedFallback) {
    if (!existingParent) return guard("no-schedule-log");
    if (!shouldWriteAutomaticScheduleLog(entryFields.from, entryFields.to)) {
      return guard("unchanged-date");
    }
  }
  if (existingParent) {
    const entryIndent = getScheduleLogEntryIndent(lines, existingParent.line);
    const lineText = formatScheduleLogEntryBullet(entryIndent, existingParent.marker, entryFields);
    return Object.freeze({
      valid: true, reason: null, changed: true, createdParent: false,
      usedFallback, insertLine: existingParent.line + 1,
      lineTexts: Object.freeze([lineText]), lineText,
    });
  }

  const markerIndent = getDependencyChildIndent(lines, taskIndex);
  const entryIndent = `${markerIndent}${SCHEDULE_LOG_INDENT_UNIT}`;
  const lineTexts = Object.freeze([
    formatScheduleLogParentBullet(markerIndent, "-"),
    formatScheduleLogEntryBullet(entryIndent, "-", entryFields),
  ]);
  return Object.freeze({
    valid: true, reason: null, changed: true, createdParent: true,
    usedFallback, insertLine: findNewTaskLogLine(lines, taskIndex), lineTexts,
    lineText: lineTexts.join("\n"),
  });
}
