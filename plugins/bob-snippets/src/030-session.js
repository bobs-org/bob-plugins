function snippetsUtf8Bytes(text) {
  return Array.from(Buffer.from(String(text || ""), "utf8"));
}

function snippetsUtf8Slice(bytes, start, end) {
  return Buffer.from(bytes.slice(start, end)).toString("utf8");
}

function snippetsIsAsciiDigitByte(byte) {
  return byte >= 48 && byte <= 57;
}

function snippetsScalarCount(text) {
  return Array.from(String(text || "")).length;
}

function snippetsEncodeOffset(text, scalarOffset, encoding) {
  const scalars = Array.from(String(text || ""));
  const prefix = scalars.slice(0, scalarOffset).join("");
  if (encoding === "utf8") return Buffer.byteLength(prefix, "utf8");
  if (encoding === "utf16") return prefix.length;
  return scalarOffset;
}

function snippetsNewlinesBeforeScalar(text, scalarOffset) {
  return Array.from(String(text || "")).slice(0, scalarOffset).filter((ch) => ch === "\n").length;
}

function snippetsNewlinesBeforeUtf16(text, offset) {
  const value = String(text || "");
  const end = Math.max(0, Math.min(offset, value.length));
  let count = 0;
  for (let i = 0; i < end; i += 1) {
    if (value.charCodeAt(i) === 10) count += 1;
  }
  return count;
}

function snippetsIndentContinuationLines(text, indent) {
  const lines = String(text || "").split("\n");
  if (lines.length === 0) return text;
  let rendered = lines[0];
  for (let i = 1; i < lines.length; i += 1) {
    rendered += "\n" + indent + lines[i];
  }
  return rendered;
}

function snippetsParsePlaceholder(bytes, start) {
  if (bytes[start] !== 36) return null;
  let cursor = start + 1;
  if (bytes[cursor] === 123) {
    cursor += 1;
    const digitsStart = cursor;
    while (cursor < bytes.length && snippetsIsAsciiDigitByte(bytes[cursor])) cursor += 1;
    if (digitsStart === cursor || bytes[cursor] !== 58) return null;
    const index = Number(snippetsUtf8Slice(bytes, digitsStart, cursor));
    if (!Number.isInteger(index)) return null;
    cursor += 1;
    let defaultValue = "";
    while (cursor < bytes.length) {
      if (bytes[cursor] === 125) {
        return { end: cursor + 1, index, defaultValue };
      }
      if (bytes[cursor] === 92 && cursor + 1 < bytes.length) {
        const next = bytes[cursor + 1];
        if (next === 92 || next === 125 || next === 36) {
          defaultValue += String.fromCharCode(next);
          cursor += 2;
          continue;
        }
        defaultValue += "\\";
        cursor += 1;
        continue;
      }
      const rest = snippetsUtf8Slice(bytes, cursor, bytes.length);
      const scalar = Array.from(rest)[0];
      if (!scalar) return null;
      defaultValue += scalar;
      cursor += Buffer.byteLength(scalar, "utf8");
    }
    return null;
  }
  const digitsStart = cursor;
  while (cursor < bytes.length && snippetsIsAsciiDigitByte(bytes[cursor])) cursor += 1;
  if (digitsStart === cursor) return null;
  const index = Number(snippetsUtf8Slice(bytes, digitsStart, cursor));
  if (!Number.isInteger(index)) return null;
  return { end: cursor, index, defaultValue: null };
}

function snippetsPlanRich(template, encoding, options = {}) {
  const bytes = snippetsUtf8Bytes(template);
  let text = "";
  const stops = new Map();
  let cursor = 0;
  let explicitExit = null;
  const indentContinuationLines = options.indentContinuationLines === true;
  const lineIndent = typeof options.lineIndent === "string" ? options.lineIndent : "";

  while (cursor < bytes.length) {
    if (bytes[cursor] === 92) {
      const start = cursor;
      while (cursor < bytes.length && bytes[cursor] === 92) cursor += 1;
      const slashCount = cursor - start;
      if (cursor < bytes.length && bytes[cursor] === 36) {
        text += "\\".repeat(Math.floor(slashCount / 2));
        if (slashCount % 2 === 1) {
          text += "$";
          cursor += 1;
          continue;
        }
      } else {
        text += snippetsUtf8Slice(bytes, start, cursor);
        continue;
      }
    }

    if (cursor < bytes.length && bytes[cursor] === 36) {
      const parsed = snippetsParsePlaceholder(bytes, cursor);
      if (parsed) {
        const location = snippetsScalarCount(text);
        const value = parsed.defaultValue == null ? "" : parsed.defaultValue;
        const length = snippetsScalarCount(value);
        if (parsed.index === 0) {
          if (explicitExit == null) explicitExit = location;
        } else if (!stops.has(parsed.index)) {
          stops.set(parsed.index, { location, length });
        }
        text += value;
        cursor = parsed.end;
        continue;
      }
    }

    const rest = snippetsUtf8Slice(bytes, cursor, bytes.length);
    const scalar = Array.from(rest)[0];
    if (!scalar) break;
    text += scalar;
    cursor += Buffer.byteLength(scalar, "utf8");
  }

  if (indentContinuationLines && lineIndent && text.includes("\n")) {
    const before = text;
    text = snippetsIndentContinuationLines(before, lineIndent);
    const indentLen = snippetsScalarCount(lineIndent);
    for (const [key, pair] of [...stops.entries()]) {
      const start = pair.location + snippetsNewlinesBeforeScalar(before, pair.location) * indentLen;
      const end = pair.location + pair.length;
      const newEnd = end + snippetsNewlinesBeforeScalar(before, end) * indentLen;
      stops.set(key, { location: start, length: newEnd - start });
    }
    if (explicitExit != null) {
      explicitExit += snippetsNewlinesBeforeScalar(before, explicitExit) * indentLen;
    }
  }

  const encodingName = encoding || "utf16";
  if (stops.size === 0 && explicitExit == null) {
    const exit = snippetsEncodeOffset(text, snippetsScalarCount(text), encodingName);
    return { text, stops: [], exit, encoding: encodingName };
  }

  const scalarCount = snippetsScalarCount(text);
  const scalarExit = explicitExit == null ? scalarCount : explicitExit;
  let lastStopEndsAtExit = false;
  if (stops.size > 0) {
    const maxIndex = Math.max(...stops.keys());
    const last = stops.get(maxIndex);
    lastStopEndsAtExit = last.location + last.length === scalarExit && scalarExit === scalarCount;
  }
  let planned = [...stops.keys()].sort((a, b) => a - b).map((index) => {
    const pair = stops.get(index);
    return { index, location: pair.location, length: pair.length };
  });
  if (!lastStopEndsAtExit) {
    planned.push({ index: 0, location: scalarExit, length: 0 });
  }
  planned = planned.map((stop) => {
    const encodedStart = snippetsEncodeOffset(text, stop.location, encodingName);
    const encodedEnd = snippetsEncodeOffset(text, stop.location + stop.length, encodingName);
    return {
      index: stop.index,
      location: encodedStart,
      length: Math.max(0, encodedEnd - encodedStart),
    };
  });
  return {
    text,
    stops: planned,
    exit: snippetsEncodeOffset(text, scalarExit, encodingName),
    encoding: encodingName,
  };
}

function snippetsApplyContinuationIndent(entry, lineIndent) {
  const indent = typeof lineIndent === "string" ? lineIndent : "";
  const text = entry && typeof entry.text === "string" ? entry.text : "";
  if (!indent || !text.includes("\n")) {
    return entry;
  }
  const before = text;
  const rendered = snippetsIndentContinuationLines(before, indent);
  const indentLen = indent.length;
  const shift = (offset) => offset + snippetsNewlinesBeforeUtf16(before, offset) * indentLen;
  const stops = (entry.stops_utf16 || []).map((stop) => {
    const start = shift(stop.location);
    const end = shift(stop.location + stop.length);
    return { index: stop.index, location: start, length: Math.max(0, end - start) };
  });
  return Object.assign({}, entry, {
    text: rendered,
    stops_utf16: stops,
    exit_utf16: shift(entry.exit_utf16 || 0),
  });
}

function snippetsSessionEmpty() {
  return {
    schemaVersion: SNIPPETS_SESSION_SCHEMA_VERSION,
    stops: [],
    index: 0,
    sessions: [],
    nextSessionId: 0,
  };
}

function snippetsSessionIsActive(session) {
  return Boolean(session && Array.isArray(session.stops) && session.stops.length > 0);
}

function snippetsSessionClone(session) {
  if (!session) return snippetsSessionEmpty();
  return {
    schemaVersion: session.schemaVersion,
    stops: session.stops.map((stop) => ({
      offset: stop.offset,
      length: stop.length,
      stopIndex: stop.stopIndex,
      session: stop.session,
    })),
    index: session.index,
    sessions: session.sessions.map((span) => ({
      id: span.id,
      start: span.start,
      end: span.end,
      trigger: span.trigger || "",
    })),
    nextSessionId: session.nextSessionId,
  };
}

function snippetsSessionCurrentStop(session) {
  if (!snippetsSessionIsActive(session)) return null;
  if (session.index < 0 || session.index >= session.stops.length) return null;
  return session.stops[session.index];
}

function snippetsInstallEmpty(session) {
  session.schemaVersion = SNIPPETS_SESSION_SCHEMA_VERSION;
  session.stops = [];
  session.index = 0;
  session.sessions = [];
  session.nextSessionId = 0;
  return session;
}

function snippetsRemoveSession(session, sessionId) {
  const oldIndex = session.index;
  const newStops = [];
  let newIndex = null;
  for (let i = 0; i < session.stops.length; i += 1) {
    const stop = session.stops[i];
    if (stop.session === sessionId) continue;
    newStops.push(stop);
    if (i <= oldIndex) newIndex = newStops.length - 1;
  }
  if (newStops.length === 0) {
    return snippetsInstallEmpty(session);
  }
  session.sessions = session.sessions.filter((span) => span.id !== sessionId);
  session.stops = newStops;
  session.index = newIndex == null ? 0 : newIndex;
  return session;
}

function snippetsExpandRich(session, rangeStart, rangeEnd, planned, options = {}) {
  const stops = Array.isArray(planned) ? planned : [];
  const contained = session.sessions.length > 0 && (() => {
    const innermost = session.sessions[session.sessions.length - 1];
    return rangeStart >= innermost.start && rangeEnd <= innermost.end;
  })();
  if (stops.length === 0) {
    if (!contained) snippetsInstallEmpty(session);
    return session;
  }
  if (contained && session.sessions.length >= SNIPPETS_MAX_SESSION_DEPTH) {
    return session;
  }
  const sessionId = session.nextSessionId;
  const newSpan = {
    id: sessionId,
    start: rangeStart,
    end: rangeEnd,
    trigger: typeof options.trigger === "string" ? options.trigger : "",
  };
  const newStops = stops.map((stop) => ({
    offset: rangeStart + stop.location,
    length: stop.length,
    stopIndex: stop.index,
    session: sessionId,
  }));
  if (contained) {
    const insertAt = session.index + 1;
    session.stops.splice(insertAt, 0, ...newStops);
    session.index = insertAt;
    session.sessions.push(newSpan);
  } else {
    session.stops = newStops;
    session.index = 0;
    session.sessions = [newSpan];
  }
  session.nextSessionId = sessionId + 1;
  return session;
}

function snippetsAdvance(session) {
  if (!snippetsSessionIsActive(session)) return null;
  if (session.index + 1 < session.stops.length) {
    session.index += 1;
    return session.stops[session.index].offset;
  }
  snippetsInstallEmpty(session);
  return null;
}

function snippetsAdvanceForEditor(session) {
  if (!snippetsSessionIsActive(session)) return null;
  const offset = snippetsAdvance(session);
  const current = snippetsSessionCurrentStop(session);
  if (!current || current.stopIndex !== 0) return offset;
  if (session.index === session.stops.length - 1) {
    const exitOffset = current.offset;
    snippetsInstallEmpty(session);
    return exitOffset;
  }
  return snippetsAdvance(session);
}

function snippetsRetreat(session) {
  if (!snippetsSessionIsActive(session) || session.index === 0) return null;
  session.index -= 1;
  return session.stops[session.index].offset;
}

function snippetsRemapStickyRight(offset, editStart, editEnd, insertedLen) {
  if (offset < editStart) return offset;
  if (offset >= editEnd) return offset - (editEnd - editStart) + insertedLen;
  return editStart + insertedLen;
}

function snippetsRemapStickyLeft(offset, editStart, editEnd, insertedLen) {
  if (offset <= editStart) return offset;
  if (offset >= editEnd) return offset - (editEnd - editStart) + insertedLen;
  return editStart;
}

function snippetsApplyEdit(session, editStart, editEnd, insertedLen) {
  if (!snippetsSessionIsActive(session)) return session;
  const start = Math.min(editStart, editEnd);
  const end = Math.max(editStart, editEnd);
  session.stops = session.stops.map((stop) => {
    if (stop.length === 0) {
      return {
        offset: snippetsRemapStickyRight(stop.offset, start, end, insertedLen),
        length: 0,
        stopIndex: stop.stopIndex,
        session: stop.session,
      };
    }
    const oldStart = stop.offset;
    const oldEnd = oldStart + stop.length;
    const newStart = snippetsRemapStickyLeft(oldStart, start, end, insertedLen);
    const newEnd = snippetsRemapStickyRight(oldEnd, start, end, insertedLen);
    return {
      offset: newStart,
      length: Math.max(0, newEnd - newStart),
      stopIndex: stop.stopIndex,
      session: stop.session,
    };
  });
  session.sessions = session.sessions.map((span) => ({
    id: span.id,
    start: snippetsRemapStickyLeft(span.start, start, end, insertedLen),
    end: snippetsRemapStickyRight(span.end, start, end, insertedLen),
    trigger: span.trigger || "",
  }));
  const stale = session.sessions
    .filter((span) => span.end <= span.start || !session.stops.some((stop) => stop.session === span.id))
    .map((span) => span.id);
  for (const sessionId of stale) {
    if (!snippetsSessionIsActive(session)) break;
    snippetsRemoveSession(session, sessionId);
  }
  return session;
}

function snippetsClear(session) {
  return snippetsInstallEmpty(session);
}

function snippetsFieldIndicator(session) {
  const current = snippetsSessionCurrentStop(session);
  if (!current || current.stopIndex < 1) return null;
  const numbered = session.stops.filter((stop) => stop.session === current.session && stop.stopIndex >= 1);
  if (numbered.length === 0) return null;
  const total = Math.max(...numbered.map((stop) => stop.stopIndex));
  return { current: current.stopIndex, total };
}

function snippetsSessionBreadcrumb(session) {
  if (!snippetsSessionIsActive(session)) return [];
  const current = snippetsSessionCurrentStop(session);
  const currentIdx = current
    ? session.sessions.findIndex((span) => span.id === current.session)
    : -1;
  const segments = [];
  for (let i = 0; i < session.sessions.length; i += 1) {
    const span = session.sessions[i];
    if (current && currentIdx >= 0) {
      if (i > currentIdx) break;
      if (span.id !== current.session && (current.offset < span.start || current.offset > span.end)) {
        continue;
      }
    }
    const numbered = session.stops.filter((stop) => stop.session === span.id && stop.stopIndex >= 1);
    if (numbered.length === 0) continue;
    const total = Math.max(...numbered.map((stop) => stop.stopIndex));
    let field = numbered[0].stopIndex;
    if (current && current.session === span.id) {
      field = current.stopIndex;
    } else if (current) {
      const containing = numbered.find((stop) => (
        current.offset >= stop.offset && current.offset <= stop.offset + Math.max(stop.length, 0)
      ));
      if (containing) field = containing.stopIndex;
    }
    segments.push({
      current: field,
      total,
      trigger: span.trigger || "",
    });
  }
  return segments;
}

function snippetsCheckpointRing() {
  return { items: [], limit: SNIPPETS_UNDO_CHECKPOINT_LIMIT };
}

function snippetsCheckpointPush(ring, checkpoint) {
  if (!ring || !Array.isArray(ring.items)) return ring;
  ring.items.push({
    key: checkpoint && checkpoint.key,
    revision: checkpoint && checkpoint.revision,
    session: snippetsSessionClone(checkpoint && checkpoint.session),
    trigger: checkpoint && checkpoint.trigger,
    rangeStart: checkpoint && checkpoint.rangeStart,
    rangeEnd: checkpoint && checkpoint.rangeEnd,
  });
  while (ring.items.length > (ring.limit || SNIPPETS_UNDO_CHECKPOINT_LIMIT)) {
    ring.items.shift();
  }
  return ring;
}

function snippetsCheckpointRestore(ring, predicate) {
  if (!ring || !Array.isArray(ring.items) || ring.items.length === 0) return null;
  for (let i = ring.items.length - 1; i >= 0; i -= 1) {
    const item = ring.items[i];
    if (typeof predicate === "function" ? predicate(item) : true) {
      ring.items.splice(i);
      return item;
    }
  }
  return null;
}
