// Exact parent-field spans for the YAML reparent offer (yaml-reparent-offer
// phase of plan:202612/ref_reparent_obsidian_gestures.md). Pure and DOM-free:
// capture the original `parent:` bytes (quoting, comments, line endings, or
// an absent field), compare them with the latest parent after Done, and
// restore only that span behind a preimage guard. Nothing here writes the
// vault or spawns bob.
const REF_YAML_PARENT_KEY_RE = /^parent[ \t]*:(.*)$/;
const REF_YAML_TRAILING_COMMENT_RE = /([ \t]+#.*)$/;
const REF_YAML_QUOTED_TRAILING_COMMENT_RE = /^([ \t]+#.*)$/;
const REF_YAML_FENCE_RE = /^(---|\.\.\.)\s*$/;

function refYamlEmptySpan(state, extras = {}) {
  return Object.freeze({
    state,
    start: -1,
    end: -1,
    raw: "",
    route: "",
    comment: "",
    lineEnding: "\n",
    count: 0,
    ...extras,
  });
}

function refYamlSplitLines(sourceText) {
  const text = String(sourceText == null ? "" : sourceText);
  const lines = [];
  let index = 0;
  let lineEnding = "\n";
  let endingSeen = false;
  while (index <= text.length) {
    const next = text.indexOf("\n", index);
    if (next < 0) {
      if (index < text.length || lines.length === 0) {
        lines.push({ text: text.slice(index), start: index, end: text.length, ending: "" });
      }
      break;
    }
    const hasCR = next > index && text[next - 1] === "\r";
    const ending = hasCR ? "\r\n" : "\n";
    if (!endingSeen) {
      lineEnding = ending;
      endingSeen = true;
    }
    lines.push({
      text: text.slice(index, hasCR ? next - 1 : next),
      start: index,
      end: next + 1,
      ending,
    });
    index = next + 1;
    if (index >= text.length) break;
  }
  return { text, lines, lineEnding: endingSeen ? lineEnding : "\n" };
}

function refYamlFindFrontmatter(sourceText) {
  const split = refYamlSplitLines(sourceText);
  const { text, lines, lineEnding } = split;
  if (!lines.length) return { state: "none", text, lines, lineEnding };
  const first = String(lines[0].text || "").replace(/^\uFEFF/, "").trim();
  if (first !== "---") return { state: "none", text, lines, lineEnding };
  let close = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (REF_YAML_FENCE_RE.test(String(lines[index].text || "").trim())) {
      close = index;
      break;
    }
  }
  if (close < 0) return { state: "unclosed", text, lines, lineEnding, open: 0 };
  return {
    state: "closed",
    text,
    lines,
    lineEnding,
    open: 0,
    close,
    yamlStart: lines[0].end,
    yamlEnd: lines[close].start,
  };
}

function refYamlParentKeys(lines, close) {
  const found = [];
  const end = close < 0 ? lines.length : close;
  for (let index = 1; index < end; index += 1) {
    const match = REF_YAML_PARENT_KEY_RE.exec(String(lines[index].text || ""));
    if (match) found.push({ index, remainder: match[1], line: lines[index] });
  }
  return found;
}

function refYamlWikiTarget(inner) {
  const text = String(inner || "");
  let end = text.length;
  const pipe = text.indexOf("|");
  const hash = text.indexOf("#");
  if (pipe !== -1) end = Math.min(end, pipe);
  if (hash !== -1) end = Math.min(end, hash);
  return text.slice(0, end).trim();
}

function refYamlScalarTarget(value) {
  const text = String(value || "").trim();
  const wiki = /^\[\[([\s\S]*?)\]\]$/.exec(text);
  if (wiki) return refYamlWikiTarget(wiki[1]);
  return text.replace(/^["']|["']$/g, "").trim();
}

function refYamlIsContinuation(lineText) {
  return /^[ \t]/.test(String(lineText || ""));
}

function refYamlCollectContinuation(lines, start, close) {
  const collected = [];
  let index = start;
  const end = close < 0 ? lines.length : close;
  while (index < end) {
    const line = lines[index];
    const text = String(line.text || "");
    if (REF_YAML_FENCE_RE.test(text.trim())) break;
    if (refYamlIsContinuation(text)) {
      collected.push(line);
      index += 1;
      continue;
    }
    if (text.trim() === "") {
      let look = index + 1;
      let hasIndented = false;
      while (look < end) {
        const next = String(lines[look].text || "");
        if (REF_YAML_FENCE_RE.test(next.trim())) break;
        if (refYamlIsContinuation(next)) { hasIndented = true; break; }
        if (next.trim() !== "") break;
        look += 1;
      }
      if (!hasIndented) break;
      collected.push(line);
      index += 1;
      continue;
    }
    break;
  }
  return collected;
}

function refYamlSplitComment(remainder, innerEnd) {
  const after = remainder.slice(innerEnd);
  const commentMatch = REF_YAML_QUOTED_TRAILING_COMMENT_RE.exec(after);
  if (commentMatch) {
    return { raw: remainder.slice(0, innerEnd), comment: commentMatch[1] };
  }
  return { raw: remainder, comment: "" };
}

function refYamlValueSpan(lines, keyIndex, remainder, close, lineEnding) {
  const rest = remainder == null ? "" : String(remainder);
  const trimmed = rest.trimStart();
  if (trimmed === "") {
    const continuation = refYamlCollectContinuation(lines, keyIndex + 1, close);
    if (continuation.length) {
      return {
        kind: "list",
        endIndex: keyIndex + continuation.length,
        endLine: continuation[continuation.length - 1],
        comment: "",
        target: "",
      };
    }
    return {
      kind: "scalar",
      endIndex: keyIndex,
      endLine: lines[keyIndex],
      comment: "",
      target: "",
    };
  }

  const quote = trimmed[0];
  if (quote === '"' || quote === "'") {
    const quoteAt = rest.indexOf(quote);
    const afterQuote = rest.slice(quoteAt + 1);
    const closeAt = afterQuote.indexOf(quote);
    if (closeAt === -1) {
      return {
        kind: "malformed",
        endIndex: keyIndex,
        endLine: lines[keyIndex],
        comment: "",
        target: refYamlScalarTarget(trimmed),
      };
    }
    const inner = afterQuote.slice(0, closeAt);
    const innerEnd = quoteAt + 1 + closeAt + 1;
    const split = refYamlSplitComment(rest, innerEnd);
    return {
      kind: "scalar",
      endIndex: keyIndex,
      endLine: lines[keyIndex],
      comment: split.comment,
      target: refYamlScalarTarget(inner),
    };
  }

  const wikiStart = rest.indexOf("[[");
  const wikiEnd = wikiStart === -1 ? -1 : rest.indexOf("]]", wikiStart + 2);
  if (wikiStart !== -1 && wikiEnd !== -1) {
    const inner = rest.slice(wikiStart + 2, wikiEnd);
    const innerEnd = wikiEnd + 2;
    const split = refYamlSplitComment(rest, innerEnd);
    return {
      kind: "scalar",
      endIndex: keyIndex,
      endLine: lines[keyIndex],
      comment: split.comment,
      target: refYamlWikiTarget(inner),
    };
  }

  const commentMatch = REF_YAML_TRAILING_COMMENT_RE.exec(rest);
  const comment = commentMatch ? commentMatch[1] : "";
  return {
    kind: "scalar",
    endIndex: keyIndex,
    endLine: lines[keyIndex],
    comment,
    target: refYamlScalarTarget(comment ? rest.slice(0, rest.length - comment.length) : rest),
  };
}

function refYamlSpanFromRange(text, startLine, endLine, extras) {
  const start = startLine.start;
  const end = endLine.end;
  return Object.freeze({
    state: extras.state,
    start,
    end,
    raw: text.slice(start, end),
    route: extras.route || "",
    comment: extras.comment || "",
    lineEnding: extras.lineEnding,
    count: extras.count || 1,
  });
}

// Exact parent field in `sourceText`: byte offsets of the whole field
// (key, value, comment, continuation, and its line ending). Absent fields
// report a zero-width insertion point just after the opening fence.
function refYamlParentSpan(sourceText) {
  const found = refYamlFindFrontmatter(sourceText);
  if (found.state === "none") return refYamlEmptySpan("no-frontmatter", { lineEnding: found.lineEnding });
  if (found.state === "unclosed") return refYamlEmptySpan("unclosed", { lineEnding: found.lineEnding });
  const keys = refYamlParentKeys(found.lines, found.close);
  if (keys.length === 0) {
    return Object.freeze({
      state: "absent",
      start: found.yamlStart,
      end: found.yamlStart,
      raw: "",
      route: "",
      comment: "",
      lineEnding: found.lineEnding,
      count: 0,
    });
  }
  if (keys.length > 1) {
    return Object.freeze({
      state: "duplicate",
      start: keys[0].line.start,
      end: keys[0].line.end,
      raw: found.text.slice(keys[0].line.start, keys[0].line.end),
      route: "",
      comment: "",
      lineEnding: found.lineEnding,
      count: keys.length,
    });
  }
  const key = keys[0];
  const value = refYamlValueSpan(found.lines, key.index, key.remainder, found.close, found.lineEnding);
  let endLine = value.endLine || key.line;
  if (value.kind === "list") {
    const continuation = refYamlCollectContinuation(found.lines, key.index + 1, found.close);
    if (continuation.length) endLine = continuation[continuation.length - 1];
  }
  const route = value.kind === "scalar"
    ? (typeof refReparentRouteOf === "function" ? refReparentRouteOf(value.target) : refYamlScalarTarget(value.target))
    : "";
  return refYamlSpanFromRange(found.text, key.line, endLine, {
    state: value.kind,
    route,
    comment: value.comment,
    lineEnding: found.lineEnding,
    count: 1,
  });
}

function refYamlRowLooksTaskOwned(row) {
  if (!row || typeof row !== "object") return false;
  const role = String(row.role || "").trim().toLowerCase();
  const owner = String(row.owner || "").trim().toLowerCase();
  if (role === "derived" && owner.includes("reading task")) return true;
  if (row.settingAction === "ref_reparent" || row.action === "ref_reparent") return true;
  return false;
}

// Positive evidence only: an exact library ref whose parent is owned by
// the reading task. Frontmatter-owned refs never qualify, and a missing
// report never infers consent.
function refYamlNoteIsTaskOwnedRef(path, report, frontmatter) {
  try {
    const notePath = typeof refReparentNotePath === "function" ? refReparentNotePath(path) : String(path || "");
    if (!notePath) return false;
    const fm = frontmatter && typeof frontmatter === "object" && !Array.isArray(frontmatter) ? frontmatter : {};
    const library = (typeof refReparentIsRefLibraryNote === "function" && refReparentIsRefLibraryNote(notePath, fm))
      || (report && report.note_kind === "reference"
        && typeof refReparentIsRefLibraryNote === "function"
        && refReparentIsRefLibraryNote(notePath, { type: "[[ref]]" }));
    if (!library) return false;
    const rows = report && Array.isArray(report.properties) ? report.properties : [];
    const parentRows = rows.filter((row) => row && row.key === "parent");
    if (parentRows.some(refYamlRowLooksTaskOwned)) return true;
    const settings = report && report.contract && Array.isArray(report.contract.settings)
      ? report.contract.settings
      : [];
    const setting = settings.find((entry) => entry && entry.id === "parent");
    if (setting && setting.action === "ref_reparent") return true;
    return false;
  } catch (_) {
    return false;
  }
}

function refYamlCaptureParentBaseline(input = {}) {
  try {
    const path = typeof refReparentNotePath === "function"
      ? refReparentNotePath(input.path || input.notePath || "")
      : String(input.path || input.notePath || "");
    const source = typeof input.source === "string" ? input.source : null;
    if (!path || source == null) return null;
    if (!refYamlNoteIsTaskOwnedRef(path, input.report, input.frontmatter)) return null;
    return Object.freeze({
      notePath: path,
      fingerprint: input.report && typeof input.report.fingerprint === "string" ? input.report.fingerprint : "",
      span: refYamlParentSpan(source),
    });
  } catch (_) {
    return null;
  }
}

function refYamlOfferPrompt(route) {
  const name = String(route || "").trim() || "that parent";
  return `Move the reading task to ${name}?`;
}

function refYamlOfferHint() {
  return "⏎ move · Esc put back";
}

function refYamlOfferDecide(input = {}) {
  const baseline = input.baseline;
  if (!baseline || !baseline.span) return { kind: "none" };
  const source = typeof input.source === "string" ? input.source : "";
  const current = refYamlParentSpan(source);
  const original = baseline.span;
  if (current.state === original.state && current.raw === original.raw && current.route === original.route) {
    return { kind: "none", current, original };
  }
  const changed = { notePath: baseline.notePath, span: current };
  const availability = input.availability && typeof input.availability === "object"
    ? input.availability
    : { available: false };
  const fallback = typeof refReparentPickerFallbackNotice === "function"
    ? refReparentPickerFallbackNotice()
    : "Changing where this reference lives here would be reverted — open its reading task and press Ctrl+Shift+M on it instead.";
  if (current.state === "duplicate" || current.state === "unclosed" || current.state === "malformed" || current.state === "list") {
    const reason = current.state === "list"
      ? "A list parent cannot move the reading task."
      : current.state === "duplicate"
        ? "Duplicate parent keys cannot move the reading task."
        : "The parent field is malformed and cannot move the reading task.";
    return {
      kind: "put-back", executable: false, reason, current, original, changed, route: "",
    };
  }
  if (availability.available !== true) {
    return {
      kind: "put-back",
      executable: false,
      reason: availability.message || fallback,
      current,
      original,
      changed,
      route: current.route,
    };
  }
  const valid = current.state === "scalar"
    && current.route
    && (typeof refReparentRouteValid === "function" ? refReparentRouteValid(current.route) : false);
  if (!valid) {
    const route = current.route;
    return {
      kind: "put-back",
      executable: false,
      reason: route
        ? `${route} is not a root area, project, or inbox route.`
        : "That parent is not a residence.",
      current,
      original,
      changed,
      route,
    };
  }
  return {
    kind: "offer",
    executable: true,
    route: current.route,
    prompt: refYamlOfferPrompt(current.route),
    hint: refYamlOfferHint(),
    current,
    original,
    changed,
  };
}

// Restore only the original parent span. The current parent bytes must
// still match the changed preimage captured at Done; a later parent edit,
// duplicate key, or malformed field refuses instead of a blind replace.
function refYamlRestoreParentSpan(currentText, originalSpan, changedSpan) {
  const text = String(currentText == null ? "" : currentText);
  if (!originalSpan || !changedSpan) return { ok: false, reason: "missing-span" };
  const current = refYamlParentSpan(text);
  if (current.state === "unclosed" || current.state === "duplicate" || current.state === "malformed") {
    return { ok: false, reason: current.state };
  }
  if (current.raw !== changedSpan.raw || current.state !== changedSpan.state) {
    return { ok: false, reason: "stale" };
  }
  if (originalSpan.state === "absent" || originalSpan.raw === "") {
    if (current.state === "absent") return { ok: true, content: text, changed: false };
    return {
      ok: true,
      content: text.slice(0, current.start) + text.slice(current.end),
      changed: true,
    };
  }
  if (current.state === "absent") {
    return {
      ok: true,
      content: text.slice(0, current.start) + originalSpan.raw + text.slice(current.end),
      changed: true,
    };
  }
  if (current.raw === originalSpan.raw) return { ok: true, content: text, changed: false };
  return {
    ok: true,
    content: text.slice(0, current.start) + originalSpan.raw + text.slice(current.end),
    changed: true,
  };
}
