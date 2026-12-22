// Closed Task Links in today's `## Pomodoros` ledger
// (plan:202612/ctrl_enter_ledger_links.md). Mirrors bob-cli's
// `retire_completed_links` for the tasks one Ctrl+Enter closed. bob-cli owns
// the shared cases in `tests/fixtures/ledger_retire/vectors.json`. Reconcile
// stays the authority, so a rule bob applies beyond this pass is left to it.

const TODAY_LINK_ENTRY_RE = /^-\s+\[([^\]]*)\]\s/;

function todayLinkIsListChild(line) {
  const indentation = tookIndentLen(line);
  return indentation > 0 && TASK_FENCE_LIST_RE.test(line.slice(indentation));
}

// Exclusive block end. A blank line belongs only when deeper text follows.
function todayLinkBlockEnd(lines, start, limit, indentation) {
  let end = start + 1;
  while (end < limit) {
    if (tookIndentLen(lines[end]) <= indentation) {
      if (lines[end].trim()) break;
      const next = lines.slice(end + 1, limit).find((line) => line.trim());
      if (next === undefined || tookIndentLen(next) <= indentation) break;
    }
    end += 1;
  }
  return end;
}

// Entries and link bullets of the ledger, or null without the section.
// Cancelled entries are not entries here, so nothing under them is touched.
function scanTodayLinkLedger(lines) {
  const { fenced } = taskMarkdownIndex(lines, null);
  const find = (from, pattern) => {
    let line = from;
    while (line < lines.length && (fenced.has(line) || !pattern.test(lines[line]))) line += 1;
    return line;
  };
  const heading = find((taskFenceFrontmatterEnd(lines) ?? -1) + 1, POMODOROS_HEADING_RE);
  if (heading >= lines.length) return null;
  const end = find(heading + 1, LEVEL_TWO_HEADING_RE);
  const entries = [];
  const bullets = [];
  for (let line = heading + 1; line < end; line += 1) {
    const match = fenced.has(line) ? null : TODAY_LINK_ENTRY_RE.exec(lines[line]);
    const mark = match && match[1].trim().toLowerCase();
    if (!match || mark === "-") continue;
    const entry = {
      line,
      end: todayLinkBlockEnd(lines, line, end, 0),
      open: mark !== "x",
      timed: pomodoroClockParseRange(lines[line]) !== null,
      // The first unfenced list child, even plain prose; null when childless.
      childIndentation: null,
    };
    entries.push(entry);
    for (let at = line + 1; at < entry.end; at += 1) {
      if (fenced.has(at) || !todayLinkIsListChild(lines[at])) continue;
      const indentation = lines[at].slice(0, tookIndentLen(lines[at]));
      if (entry.childIndentation === null) entry.childIndentation = indentation;
      const links = isTaskLinkExclusionLine(lines[at]) ? [] : getBlockLinkTokenCandidates(lines[at]);
      if (links.length === 0) continue;
      bullets.push({
        entry,
        line: at,
        end: todayLinkBlockEnd(lines, at, entry.end, indentation.length),
        indentation,
        dedicated: getPomodoroWorkLogTaskLinkTarget(lines[at]) !== null,
        links,
      });
    }
  }
  return { heading, end, entries, bullets };
}

function todayLinkLines(text) {
  return splitTextByLineEndings(text).map((line) => line.text);
}

// True when the line is a link bullet under an open entry: the lines the
// Ctrl+Enter pass owns, so no other strike may touch them.
function todayTaskLinkIsPlanned(text, line) {
  const ledger = scanTodayLinkLedger(todayLinkLines(text));
  return Boolean(ledger && ledger.bullets.some((bullet) => bullet.line === line && bullet.entry.open));
}

// Character range of the section, heading included, or null.
function todayLinkSectionRange(text) {
  const rows = splitTextByLineEndings(text);
  const ledger = scanTodayLinkLedger(rows.map((row) => row.text));
  if (!ledger) return null;
  const length = (from, to) => rows.slice(from, to)
    .reduce((sum, row) => sum + row.text.length + row.ending.length, 0);
  const start = length(0, ledger.heading);
  return { start, end: start + length(ledger.heading, ledger.end) };
}

// Status symbol of the one task line that owns the block ID. Null when the ID
// is missing, ambiguous, or not on a checkbox.
function todayLinkTaskSymbol(text, blockId) {
  const lines = todayLinkLines(text);
  const { fenced } = taskMarkdownIndex(lines, null);
  const hits = lines.filter((line, at) => !fenced.has(at) && getTrailingBlockId(line) === blockId);
  const status = hits.length === 1 ? getTaskStatusForLine(hits[0]) : null;
  return status ? status.symbol : null;
}

function todayLinkIdentityKey(link, dailyPath, resolveLinkPath) {
  const resolved = link.pathPart ? resolveLinkPath(link.pathPart, dailyPath) : dailyPath;
  const path = resolved && typeof resolved === "object" ? resolved.path : resolved;
  return path ? retirementIdentityKey(path, link.blockId) : null;
}

// Strike one link and drop its `!`. Every 🍅 before it goes, and a completed
// destination gets one back unless the link was an embed or an unmarked strike.
function retireTodayLinkToken(line, link, completedDestination) {
  const spans = getStrikethroughSpans(line);
  const exact = spans.find((span) => span.start === link.startIndex && span.end === link.endIndex);
  const struck = rangeIsStruck(link.startIndex, link.endIndex, spans);
  const start = exact ? exact.start - 2 : link.startIndex;
  const end = exact ? exact.end + 2 : link.endIndex;
  const prefix = getPomodoroMarkerPrefix(line, start);
  const wikilink = line.slice(link.startIndex + (link.embedded ? 1 : 0), link.endIndex);
  const marked = completedDestination && !link.embedded && (!struck || prefix.count > 0);
  // A neighbouring `~~` would otherwise merge with the new strike.
  const before = !struck && line.slice(0, link.startIndex).endsWith("~~") ? " " : "";
  const after = !struck && line.startsWith("~~", link.endIndex) ? " " : "";
  const token = struck && !exact ? wikilink : `~~${wikilink}~~`;
  return line.slice(0, prefix.start) + before + (marked ? `${POMODORO_MARKER} ` : "") +
    token + after + line.slice(end);
}

// Plan the pass over one note text. Pure. Links to `closed` under open entries
// are struck; a dedicated one joins the running session, else the last
// completed one. `touchedEntryLines` are the 1-based lines of surviving open
// entries, and `lineFor` maps a cursor line into the new text.
function planTodayTaskLinkRetirement(text, dailyPath, closed, resolveLinkPath) {
  const source = String(text || "");
  const rows = splitTextByLineEndings(source);
  const lines = rows.map((row) => row.text);
  const ledger = scanTodayLinkLedger(lines);
  const unchanged = { text: source, changed: false, retired: [], touchedEntryLines: [], lineFor: (line) => line };
  if (!ledger) return unchanged;

  const wanted = new Set(Array.from(closed || []).map(({ path, blockId }) => retirementIdentityKey(path, blockId)));
  const keyOf = (link) => todayLinkIdentityKey(link, dailyPath, resolveLinkPath);
  const parents = ledger.entries.filter((entry) => entry.childIndentation !== null);
  const target = parents.find((entry) => entry.open && entry.timed) ||
    parents.filter((entry) => !entry.open).pop() || null;
  // Duplicates are judged against the destination as it stood before the pass.
  const there = new Set(ledger.bullets.filter((bullet) => bullet.entry === target)
    .flatMap((bullet) => bullet.links.map(keyOf)));

  const edits = new Map();
  const dropped = new Set();
  const moves = [];
  const gone = [];
  const touched = new Set();
  const retired = new Set();
  for (const bullet of ledger.bullets) {
    const links = bullet.entry.open ? bullet.links.filter((link) => wanted.has(keyOf(link))) : [];
    if (links.length === 0) continue;
    const leaving = Boolean(target) && bullet.entry !== target && bullet.dedicated;
    const duplicate = leaving && bullet.end === bullet.line + 1 && there.has(keyOf(links[0]));
    let next = lines[bullet.line];
    for (const link of links.slice().reverse()) {
      next = retireTodayLinkToken(next, link, leaving && !target.open);
    }
    if (!leaving && next === lines[bullet.line]) continue;
    touched.add(bullet.entry);
    links.forEach((link) => retired.add(keyOf(link)));
    if (duplicate) {
      dropped.add(bullet.line);
      gone.push(bullet);
      continue;
    }
    edits.set(bullet.line, next);
    if (!leaving) continue;
    touched.add(target);
    // A nested bullet already travels inside its parent's block.
    if (moves.length > 0 && bullet.line < moves[moves.length - 1].end) continue;
    moves.push(bullet);
    gone.push(bullet);
  }
  if (touched.size === 0) return unchanged;

  const rowAt = (from) => ({ from, text: edits.get(from) ?? lines[from], ending: rows[from].ending });
  const carried = [];
  const removed = new Set(dropped);
  for (const bullet of moves) {
    for (let at = bullet.line; at < bullet.end; at += 1) {
      removed.add(at);
      if (dropped.has(at)) continue;
      const row = rowAt(at);
      if (row.text.startsWith(bullet.indentation)) {
        row.text = target.childIndentation + row.text.slice(bullet.indentation.length);
      }
      carried.push(row);
    }
  }
  let output = [];
  for (let at = 0; at <= lines.length; at += 1) {
    if (target && at === target.end) output.push(...carried);
    if (at < lines.length && !removed.has(at)) output.push(rowAt(at));
  }

  // Entries keep their order, so ordinals pair each one with its old self.
  // Only an entry this pass emptied goes, with whatever text it still holds.
  const rescanned = scanTodayLinkLedger(output.map((row) => row.text));
  const emptied = new Set();
  rescanned.entries.forEach((entry, ordinal) => {
    if (entry.childIndentation !== null || !touched.has(ledger.entries[ordinal])) return;
    touched.delete(ledger.entries[ordinal]);
    for (let at = entry.line; at < entry.end; at += 1) emptied.add(at);
  });
  output = output.filter((_row, at) => !emptied.has(at));

  // Every line but the last needs an ending; the last keeps the file's own.
  const ending = source.includes("\r\n") ? "\r\n" : "\n";
  output.forEach((row, at) => {
    row.ending = at === output.length - 1 ? rows[rows.length - 1].ending : row.ending || ending;
  });

  const placed = new Map(output.map((row, at) => [row.from, at]));
  const lineFor = (line) => {
    const block = gone.find((bullet) => line >= bullet.line && line < bullet.end);
    if (!block && placed.has(line)) return placed.get(line);
    // A second Ctrl+Enter on the row or a plain child could close the session,
    // so prefer a sibling link, then the inert section heading.
    const siblings = block ? ledger.bullets.filter((bullet) =>
      bullet.entry === block.entry && bullet.dedicated &&
      bullet.indentation === block.indentation && !removed.has(bullet.line)) : [];
    const sibling = siblings.find((bullet) => bullet.line >= block.end) || siblings[siblings.length - 1];
    return placed.get(sibling ? sibling.line : ledger.heading);
  };
  const next = output.map((row) => row.text + row.ending).join("");
  return {
    text: next,
    changed: next !== source,
    retired: [...retired],
    touchedEntryLines: [...touched].filter((entry) => entry.open)
      .map((entry) => placed.get(entry.line) + 1).sort((left, right) => left - right),
    lineFor,
  };
}

// Cursor line after putting a remembered section back: the reopened task's
// planned link when the cursor was on that task, else the same line of text.
function todayLinkRestoredLine(before, after, line, linksTask) {
  const from = todayLinkLines(before);
  const to = todayLinkLines(after);
  const old = scanTodayLinkLedger(from);
  const ledger = scanTodayLinkLedger(to);
  if (line < old.heading) return line;
  if (line >= old.end) return line + ledger.end - old.end;
  const planned = linksTask(from[line]) &&
    ledger.bullets.find((bullet) => bullet.entry.open && linksTask(to[bullet.line]));
  if (planned) return planned.line;
  const same = to.indexOf(from[line], ledger.heading);
  return same >= 0 && same < ledger.end ? same : ledger.heading;
}
