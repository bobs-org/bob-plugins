// Shared daily-note `## Gaps` row parser. JS twin of bob-cli's
// `src/native/gap_notes/parse.rs`: one reusable Gap Note line per gap,
// pinned to a clock minute. Readers never repair; writers never reorder.
// Indented child bullets are authored detail and travel with the row.
//
// Pinned by `scripts/fixtures/gap_notes/vectors.json`, byte-identical to
// bob-cli's `tests/fixtures/gap_notes/vectors.json` (groups `rows` and
// `write` run here; `join` and `offer` stay Rust-owned).

function gapNotesLineRecords(source) {
  const text = String(source == null ? "" : source);
  const records = [];
  let cursor = 0;
  // The next `\r` is searched again only once the cursor passes it, so a
  // note without carriage returns scans its text once instead of once per
  // line (the per-keystroke Gaps painter parses whole daily notes).
  let cr = text.indexOf("\r");
  while (cursor < text.length) {
    let end = text.indexOf("\n", cursor);
    if (cr >= 0 && cr < cursor) cr = text.indexOf("\r", cursor);
    if (end < 0 || (cr >= 0 && cr < end)) end = cr;
    if (end < 0) {
      records.push({ text: text.slice(cursor), start: cursor, end: text.length, nextStart: text.length, eol: "" });
      break;
    }
    let eol = text[end];
    let nextStart = end + 1;
    if (eol === "\r" && text[nextStart] === "\n") {
      eol = "\r\n";
      nextStart += 1;
    }
    records.push({ text: text.slice(cursor, end), start: cursor, end, nextStart, eol });
    cursor = nextStart;
  }
  return records;
}

function gapNotesFrontmatterEnd(lines) {
  if (!lines.length || lines[0].text.trimEnd() !== "---") return null;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].text.trimEnd() === "---") return index;
  }
  return null;
}

function gapNotesFenceMarker(line) {
  let spaces = 0;
  while (line[spaces] === " ") spaces += 1;
  if (spaces > 3) return null;
  const code = line.charCodeAt(spaces);
  if (code !== 96 && code !== 126) return null;
  let length = 0;
  while (line.charCodeAt(spaces + length) === code) length += 1;
  return length >= 3 ? { code, length, offset: spaces } : null;
}

function gapNotesClosesFence(line, open) {
  const marker = gapNotesFenceMarker(line);
  if (!marker || marker.code !== open.code || marker.length < open.length) return false;
  return line.slice(marker.offset + marker.length).trim() === "";
}

function gapNotesTrimOneOrMoreSpaces(value) {
  if (!value || (value[0] !== " " && value[0] !== "\t")) return null;
  const trimmed = value.trimStart();
  return trimmed.length < value.length ? trimmed : null;
}

function gapNotesIsGapsHeading(line) {
  if (!line.startsWith("##")) return false;
  const afterHashes = gapNotesTrimOneOrMoreSpaces(line.slice(2));
  if (afterHashes === null) return false;
  if (!afterHashes.startsWith("Gaps")) return false;
  const rest = afterHashes.slice("Gaps".length);
  return rest === "" || /^\s/u.test(rest);
}

function gapNotesIsLevelTwoHeading(line) {
  if (!line.startsWith("##")) return false;
  return gapNotesTrimOneOrMoreSpaces(line.slice(2)) !== null;
}

function gapNotesHeaderIndexes(lines) {
  const frontmatterEnd = gapNotesFrontmatterEnd(lines);
  let fence = null;
  const found = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (frontmatterEnd !== null && index <= frontmatterEnd) continue;
    const line = lines[index].text;
    if (fence) {
      if (gapNotesClosesFence(line, fence)) fence = null;
      continue;
    }
    const marker = gapNotesFenceMarker(line);
    if (marker) {
      fence = marker;
      continue;
    }
    if (gapNotesIsGapsHeading(line)) found.push(index);
  }
  return found;
}

function gapNotesSectionEnd(lines, header) {
  const frontmatterEnd = gapNotesFrontmatterEnd(lines);
  let fence = null;
  for (let index = header + 1; index < lines.length; index += 1) {
    if (frontmatterEnd !== null && index <= frontmatterEnd) continue;
    const line = lines[index].text;
    if (fence) {
      if (gapNotesClosesFence(line, fence)) fence = null;
      continue;
    }
    const marker = gapNotesFenceMarker(line);
    if (marker) {
      fence = marker;
      continue;
    }
    if (gapNotesIsLevelTwoHeading(line)) return index;
  }
  return lines.length;
}

function gapNotesFencedLines(lines, start, end) {
  const fenced = new Set();
  let fence = null;
  for (let index = start; index < end; index += 1) {
    const line = lines[index].text;
    if (fence) {
      fenced.add(index);
      if (gapNotesClosesFence(line, fence)) fence = null;
      continue;
    }
    const marker = gapNotesFenceMarker(line);
    if (marker) {
      fenced.add(index);
      fence = marker;
    }
  }
  return fenced;
}

function gapNotesChildrenEnd(lines, rowIndex, sectionEnd, fenced) {
  let end = rowIndex + 1;
  while (end < sectionEnd) {
    if (fenced.has(end)) break;
    const line = lines[end].text;
    if (line.trim() === "") {
      let probe = end + 1;
      let belongs = false;
      while (probe < sectionEnd) {
        const next = lines[probe].text;
        if (next.trim() === "") {
          probe += 1;
          continue;
        }
        belongs = next.startsWith(" ") || next.startsWith("\t");
        break;
      }
      if (belongs) {
        end += 1;
        continue;
      }
      break;
    }
    if (line.startsWith(" ") || line.startsWith("\t")) {
      end += 1;
      continue;
    }
    break;
  }
  return end;
}

function gapNotesLooksRowLike(line) {
  if (!line.startsWith("-")) return false;
  const afterDash = line.slice(1);
  if (afterDash[0] !== " " && afterDash[0] !== "\t") return false;
  const rest = afterDash.slice(1);
  return rest.startsWith("**") || rest.startsWith("~~");
}

function gapNotesWallMinutes(value) {
  const text = String(value == null ? "" : value).trim();
  if (text.includes(":")) {
    const colon = text.indexOf(":");
    if (text.indexOf(":", colon + 1) >= 0) return null;
    const left = text.slice(0, colon).trim();
    const right = text.slice(colon + 1).trim();
    if (!left || !right) return null;
    if (!/^\+?\d+$/.test(left) || !/^\+?\d+$/.test(right)) return null;
    if (right.length !== 2) return null;
    const hour = Number(left);
    const minute = Number(right);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
    if (hour > 23 || minute > 59) return null;
    return hour * 60 + minute;
  }
  if (text.length !== 4 || !/^\d{4}$/.test(text)) return null;
  const hour = Number(text.slice(0, 2));
  const minute = Number(text.slice(2));
  if (hour > 23 || minute > 59) return null;
  return hour * 60 + minute;
}

function gapNotesFormatHhmm(minutes) {
  const value = Number(minutes);
  return String(Math.floor(value / 60)).padStart(2, "0") + String(value % 60).padStart(2, "0");
}

function gapNotesParsePin(value) {
  if (Number.isInteger(value) && value >= 0 && value < 1440) return value;
  const minutes = gapNotesWallMinutes(value);
  return minutes === null ? null : minutes;
}

function gapNotesRowBase(lines, source, index, sectionEnd, fenced, reason) {
  const childrenEnd = gapNotesChildrenEnd(lines, index, sectionEnd, fenced);
  const record = lines[index];
  const last = lines[Math.max(index, childrenEnd - 1)];
  const subtreeEnd = last ? last.nextStart : record.nextStart;
  return {
    lineIndex: index,
    line: index + 1,
    kind: "malformed",
    minutes: null,
    hhmm: null,
    text: null,
    childrenEnd,
    children: Math.max(0, childrenEnd - index - 1),
    malformedReason: reason,
    duplicatePin: false,
    tooLong: false,
    lineStart: record.start,
    lineEnd: record.end,
    subtreeStart: record.start,
    subtreeEnd,
    subtree: source.slice(record.start, subtreeEnd),
    childrenText: source.slice(record.nextStart, subtreeEnd),
  };
}

function gapNotesParseRow(lines, source, index, sectionEnd, fenced) {
  const line = lines[index].text;
  const trimmedEnd = line.trimEnd();
  if (line.startsWith(" ") || line.startsWith("\t")) {
    if (gapNotesLooksRowLike(line.trimStart())) {
      return gapNotesRowBase(lines, source, index, sectionEnd, fenced, "indented");
    }
    return null;
  }
  if (!gapNotesLooksRowLike(trimmedEnd)) return null;
  const end = gapNotesChildrenEnd(lines, index, sectionEnd, fenced);
  const base = {
    lineIndex: index,
    line: index + 1,
    kind: "malformed",
    minutes: null,
    hhmm: null,
    text: null,
    childrenEnd: end,
    children: Math.max(0, end - index - 1),
    malformedReason: "malformed",
    duplicatePin: false,
    tooLong: false,
  };
  const afterDash = line.slice(1).replace(/^[ \t]/, "");
  if (!afterDash.startsWith("**")) return { ...base, ...gapNotesRowOffsets(lines, source, index, end) };
  const close = afterDash.indexOf("**", 2);
  if (close < 0) return { ...base, ...gapNotesRowOffsets(lines, source, index, end) };
  const minutes = gapNotesWallMinutes(afterDash.slice(2, close));
  if (minutes === null) return { ...base, ...gapNotesRowOffsets(lines, source, index, end) };
  const text = afterDash.slice(close + 2).trim();
  if (!text) {
    return {
      ...base,
      ...gapNotesRowOffsets(lines, source, index, end),
      kind: "empty",
      minutes,
      hhmm: gapNotesFormatHhmm(minutes),
      text: null,
      malformedReason: null,
    };
  }
  return {
    ...base,
    ...gapNotesRowOffsets(lines, source, index, end),
    kind: "note",
    minutes,
    hhmm: gapNotesFormatHhmm(minutes),
    text,
    tooLong: [...text].length > 200,
    malformedReason: null,
  };
}

function gapNotesRowOffsets(lines, source, index, childrenEnd) {
  const record = lines[index];
  const last = lines[Math.max(index, childrenEnd - 1)];
  const subtreeEnd = last ? last.nextStart : record.nextStart;
  return {
    lineStart: record.start,
    lineEnd: record.end,
    subtreeStart: record.start,
    subtreeEnd,
    subtree: source.slice(record.start, subtreeEnd),
    childrenText: source.slice(record.nextStart, subtreeEnd),
  };
}

function gapNotesMarkDuplicatePins(rows) {
  const notePins = new Set();
  for (const row of rows) {
    if (row.kind !== "note" || !Number.isInteger(row.minutes)) continue;
    row.duplicatePin = notePins.has(row.minutes);
    notePins.add(row.minutes);
  }
  const seenEmpty = new Set();
  for (const row of rows) {
    if (row.kind !== "empty" || !Number.isInteger(row.minutes)) continue;
    row.duplicatePin = notePins.has(row.minutes) || seenEmpty.has(row.minutes);
    seenEmpty.add(row.minutes);
  }
}

function gapNotesParseAllSections(source) {
  const text = String(source == null ? "" : source);
  const lines = gapNotesLineRecords(text);
  const headers = gapNotesHeaderIndexes(lines);
  const sections = [];
  for (const header of headers) {
    const end = gapNotesSectionEnd(lines, header);
    const fenced = gapNotesFencedLines(lines, header + 1, end);
    const rows = [];
    let index = header + 1;
    while (index < end) {
      if (fenced.has(index)) {
        index += 1;
        continue;
      }
      const row = gapNotesParseRow(lines, text, index, end, fenced);
      if (!row) {
        index += 1;
        continue;
      }
      rows.push(row);
      index = Math.max(row.childrenEnd, index + 1);
    }
    sections.push({
      headerLine: header,
      headerNumber: header + 1,
      contentStart: header + 1,
      contentEnd: end,
      sectionEndOffset: end < lines.length ? lines[end].start : text.length,
      rows,
      lines,
      source: text,
    });
  }
  gapNotesMarkDuplicatePins(sections.flatMap((section) => section.rows));
  return sections;
}

function gapNotesParseSection(source) {
  const sections = gapNotesParseAllSections(source);
  if (!sections.length) return null;
  const first = sections[0];
  return {
    headerLine: first.headerLine,
    headerNumber: first.headerNumber,
    headerStart: first.lines[first.headerLine].start,
    contentStart: first.contentStart,
    contentEnd: first.contentEnd,
    sectionEndOffset: first.sectionEndOffset,
    rows: first.rows,
    duplicateHeaders: sections.slice(1).map((section) => section.headerLine),
    duplicateNumbers: sections.slice(1).map((section) => section.headerNumber),
    lines: first.lines,
    source: first.source,
  };
}
