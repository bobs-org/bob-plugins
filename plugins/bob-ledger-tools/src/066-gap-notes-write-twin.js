// Shared `## Gaps` row writer: upsert and clear with implicit creation.
// JS twin of bob-cli's `src/native/gap_notes/write.rs`. Writers touch only
// the first real `## Gaps` section and never reorder, renumber, or rewrite
// rows they do not own. A skip writes nothing: only a successful upsert or
// clear mutates the note.

function gapNotesWriterBuffer(source) {
  const text = String(source == null ? "" : source);
  const ending = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(/\r\n|\r|\n/);
  if (lines.length && lines[lines.length - 1] === "" && /(?:\r\n|\r|\n)$/.test(text)) lines.pop();
  return {
    lines,
    ending,
    trailing: /(?:\r\n|\r|\n)$/.test(text),
    render() {
      if (!this.lines.length) return this.trailing ? this.ending : "";
      return this.lines.join(this.ending) + (this.trailing ? this.ending : "");
    },
  };
}

function gapNotesFormatRow(pin, text) {
  return "- **" + gapNotesFormatHhmm(pin) + "** " + text;
}

function gapNotesWriterRefusal(value) {
  const trimmed = String(value == null ? "" : value).trim();
  if (!trimmed) return "empty";
  if (trimmed.includes("\n") || trimmed.includes("\r")) return "multiline";
  if ([...trimmed].length > 200) return "too_long";
  return null;
}

function gapNotesWriterRefusalMessage(refusal) {
  if (refusal === "empty") return "a gap note needs one line of text";
  if (refusal === "multiline") return "a gap note is one line; children hold detail";
  if (refusal === "too_long") return "a gap note is at most 200 characters";
  return "a gap note could not be written";
}

function gapNotesWriterInsertIndex(section, lines, pin) {
  for (const row of section.rows) {
    if (Number.isInteger(row.minutes) && row.minutes > pin) return row.lineIndex;
  }
  if (section.rows.length) {
    const last = section.rows[section.rows.length - 1];
    return last.childrenEnd;
  }
  let at = section.headerLine + 1;
  if (lines[at] !== undefined && String(lines[at]).trim() === "") at += 1;
  return at;
}

function gapNotesWriterAppendSection(buffer, pin, text) {
  while (buffer.lines.length && String(buffer.lines[buffer.lines.length - 1]).trim() === "") buffer.lines.pop();
  if (buffer.lines.length) buffer.lines.push("");
  buffer.lines.push("## Gaps");
  buffer.lines.push("");
  buffer.lines.push(gapNotesFormatRow(pin, text));
  buffer.trailing = true;
  return buffer.render();
}

function gapNotesWriterOtherH2(line) {
  if (!line.startsWith("##")) return false;
  return gapNotesTrimOneOrMoreSpaces(line.slice(2)) !== null;
}

function gapNotesWriterSectionContentEnd(lines, header) {
  const records = gapNotesLineRecords(lines.join("\n"));
  const frontmatterEnd = gapNotesFrontmatterEnd(records);
  let fence = null;
  for (let index = header + 1; index < lines.length; index += 1) {
    if (frontmatterEnd !== null && index <= frontmatterEnd) continue;
    const line = String(lines[index]);
    if (fence) {
      if (gapNotesClosesFence(line, fence)) fence = null;
      continue;
    }
    const marker = gapNotesFenceMarker(line);
    if (marker) {
      fence = marker;
      continue;
    }
    if (gapNotesIsGapsHeading(line) || gapNotesWriterOtherH2(line)) return index;
  }
  return lines.length;
}

function gapNotesWriterDropEmptySection(buffer, headerAt) {
  const end = gapNotesWriterSectionContentEnd(buffer.lines, headerAt);
  const content = buffer.lines.slice(headerAt + 1, end);
  if (!content.every((line) => String(line).trim() === "")) return;
  const atEof = end === buffer.lines.length;
  buffer.lines.splice(headerAt, end - headerAt);
  if (atEof) {
    while (buffer.lines.length && String(buffer.lines[buffer.lines.length - 1]).trim() === "") buffer.lines.pop();
    buffer.trailing = true;
  }
}

function gapNotesUpsert(source, pin, text) {
  const minutes = gapNotesParsePin(pin);
  if (minutes === null) return { ok: false, refusal: "invalid_pin" };
  const trimmed = String(text == null ? "" : text).trim();
  const refusal = gapNotesWriterRefusal(text);
  if (refusal) return { ok: false, refusal };
  const buffer = gapNotesWriterBuffer(source);
  const parsed = gapNotesParseSection(buffer.lines.join("\n"));
  if (!parsed) return { ok: true, postimage: gapNotesWriterAppendSection(buffer, minutes, trimmed), replaced: false };
  const hit = parsed.rows.find((row) => row.kind === "note" && row.minutes === minutes) ||
    parsed.rows.find((row) => row.kind === "empty" && row.minutes === minutes);
  if (hit) {
    buffer.lines[hit.lineIndex] = gapNotesFormatRow(minutes, trimmed);
    buffer.trailing = /(?:\r\n|\r|\n)$/.test(String(source == null ? "" : source));
    return { ok: true, postimage: buffer.render(), replaced: true };
  }
  const insertAt = gapNotesWriterInsertIndex(parsed, buffer.lines, minutes);
  buffer.lines.splice(Math.min(insertAt, buffer.lines.length), 0, gapNotesFormatRow(minutes, trimmed));
  buffer.trailing = true;
  return { ok: true, postimage: buffer.render(), replaced: false };
}

function gapNotesClear(source, pin) {
  const text = String(source == null ? "" : source);
  const minutes = gapNotesParsePin(pin);
  if (minutes === null) return { ok: true, postimage: text, cleared: false };
  const buffer = gapNotesWriterBuffer(source);
  const parsed = gapNotesParseSection(buffer.lines.join("\n"));
  if (!parsed) return { ok: true, postimage: text, cleared: false };
  const hit = parsed.rows.find((row) => row.kind === "note" && row.minutes === minutes) ||
    parsed.rows.find((row) => row.kind === "empty" && row.minutes === minutes);
  if (!hit) return { ok: true, postimage: text, cleared: false };
  buffer.lines.splice(hit.lineIndex, Math.max(hit.childrenEnd, hit.lineIndex + 1) - hit.lineIndex);
  buffer.trailing = /(?:\r\n|\r|\n)$/.test(text);
  gapNotesWriterDropEmptySection(buffer, parsed.headerLine);
  return { ok: true, postimage: buffer.render(), cleared: true };
}

const gapNotesModel = Object.freeze({
  parseSection: gapNotesParseSection,
  parseAllSections: gapNotesParseAllSections,
  parsePin: gapNotesParsePin,
  formatHhmm: gapNotesFormatHhmm,
  upsert: gapNotesUpsert,
  clear: gapNotesClear,
  refusalMessage: gapNotesWriterRefusalMessage,
});
