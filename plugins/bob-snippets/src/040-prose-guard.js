function snippetsIsWhitespaceChar(ch) {
  return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v";
}

function snippetsIsAsciiDigitChar(ch) {
  return ch >= "0" && ch <= "9";
}

function snippetsIsWordContinueChar(ch) {
  if (!ch) return false;
  if (ch === "_") return true;
  if (/\p{L}/u.test(ch) || /\p{N}/u.test(ch)) return true;
  return false;
}

function snippetsCodePointAt(text, offset) {
  if (offset < 0 || offset >= text.length) return "";
  const code = text.charCodeAt(offset);
  if (code >= 0xd800 && code <= 0xdbff && offset + 1 < text.length) {
    const next = text.charCodeAt(offset + 1);
    if (next >= 0xdc00 && next <= 0xdfff) return text.slice(offset, offset + 2);
  }
  return text.charAt(offset);
}

function snippetsCodePointBefore(text, offset) {
  if (offset <= 0) return "";
  const prev = text.charCodeAt(offset - 1);
  if (prev >= 0xdc00 && prev <= 0xdfff && offset >= 2) {
    const hi = text.charCodeAt(offset - 2);
    if (hi >= 0xd800 && hi <= 0xdbff) return text.slice(offset - 2, offset);
  }
  return text.charAt(offset - 1);
}

function snippetsWordLeftBoundaryAllows(left, prefix) {
  if (!left) return true;
  if (snippetsIsWhitespaceChar(left)) return true;
  if (SNIPPETS_WORD_LEFT_PUNCT.has(left)) return true;
  if (left === "[") {
    const before = snippetsCodePointBefore(prefix, Math.max(0, prefix.length - left.length));
    return before !== "[";
  }
  return false;
}

function snippetsWordRightBoundaryAllows(right) {
  if (!right) return true;
  if (snippetsIsWhitespaceChar(right)) return true;
  if (snippetsIsWordContinueChar(right)) return false;
  return true;
}

function snippetsIsStandaloneShiftLine(lineText, triggerStart, triggerEnd) {
  const trimmed = String(lineText || "").trim();
  if (!trimmed.startsWith("--")) return false;
  const rest = trimmed.slice(2);
  if (rest === "") return true;
  for (let i = 0; i < rest.length; i += 1) {
    if (!snippetsIsAsciiDigitChar(rest.charAt(i))) return false;
  }
  return true;
}

function snippetsSuffixBoundaryAllows(entry, lineText, triggerStart, triggerEnd) {
  const left = snippetsCodePointBefore(lineText, triggerStart);
  const right = snippetsCodePointAt(lineText, triggerEnd);
  if (entry.trigger === "--") {
    if (!left || snippetsIsWhitespaceChar(left)) return false;
    if (left === "-") return false;
    if (triggerStart >= 2 && lineText.slice(triggerStart - 2, triggerStart) === "<!") return false;
    if (right === "-" || snippetsIsAsciiDigitChar(right)) return false;
    if (snippetsIsStandaloneShiftLine(lineText, triggerStart, triggerEnd)) return false;
    return true;
  }
  if (left === "-") return false;
  if (right === "-" || snippetsIsAsciiDigitChar(right)) return false;
  if (snippetsIsStandaloneShiftLine(lineText, triggerStart, triggerEnd)) return false;
  return true;
}

function snippetsOddUnescapedBackticks(lineText, end) {
  let i = 0;
  let ticks = 0;
  const limit = Math.max(0, Math.min(end, lineText.length));
  while (i < limit) {
    if (i + 2 < limit && lineText.slice(i, i + 3) === "```") {
      i += 3;
      continue;
    }
    if (lineText.charAt(i) === "`" && !snippetsIsEscapedAt(lineText, i)) ticks += 1;
    i += 1;
  }
  return ticks % 2 === 1;
}

function snippetsIsEscapedAt(text, index) {
  let backslashes = 0;
  let cursor = index;
  while (cursor > 0 && text.charAt(cursor - 1) === "\\") {
    backslashes += 1;
    cursor -= 1;
  }
  return backslashes % 2 === 1;
}

function snippetsRangesOverlap(aStart, aEnd, bStart, bEnd) {
  const aLen = aEnd - aStart;
  const bLen = bEnd - bStart;
  const left = Math.max(aStart, bStart);
  const right = Math.min(aEnd, bEnd);
  if (right > left) return true;
  if (aLen === 0 && bStart <= aStart && aStart < bEnd) return true;
  if (bLen === 0 && aStart <= bStart && bStart < aEnd) return true;
  return false;
}

function snippetsIsInsidePair(lineText, triggerStart, triggerEnd, open, close) {
  const haystack = String(lineText || "");
  const openLen = open.length;
  const closeLen = close.length;
  let i = 0;
  let openAt = null;
  while (i < haystack.length) {
    if (i + openLen <= haystack.length && haystack.slice(i, i + openLen) === open) {
      if (openAt == null) openAt = i;
      i += openLen;
      continue;
    }
    if (
      openAt != null &&
      i + closeLen <= haystack.length &&
      haystack.slice(i, i + closeLen) === close
    ) {
      const start = openAt;
      const end = i + closeLen;
      if (snippetsRangesOverlap(start, end, triggerStart, triggerEnd)) return true;
      openAt = null;
      i += closeLen;
      continue;
    }
    i += 1;
  }
  if (openAt != null && triggerEnd > openAt) return true;
  return false;
}

function snippetsIsInsideHtmlComment(lineText, triggerStart, triggerEnd) {
  return snippetsIsInsidePair(lineText, triggerStart, triggerEnd, "<!--", "-->");
}

function snippetsIsInsideDataviewField(lineText, triggerStart, triggerEnd, open, close) {
  const haystack = String(lineText || "");
  let i = 0;
  while (i < haystack.length) {
    if (haystack.charAt(i) !== open) {
      i += 1;
      continue;
    }
    if (open === "[" && haystack.charAt(i + 1) === "[") {
      i += 2;
      continue;
    }
    if (open === "(" && haystack.charAt(i + 1) === "(") {
      i += 2;
      continue;
    }
    const start = i;
    const inner = haystack.slice(i + 1);
    const colonAt = inner.indexOf("::");
    if (colonAt < 0) {
      i += 1;
      continue;
    }
    const closeAt = haystack.indexOf(close, i + 1 + colonAt + 2);
    if (closeAt < 0) {
      if (triggerEnd > start) return true;
      i += 1;
      continue;
    }
    if (snippetsRangesOverlap(start, closeAt + 1, triggerStart, triggerEnd)) return true;
    i = closeAt + 1;
  }
  return false;
}

function snippetsIsSyntaxSigilToken(lineText, triggerStart, triggerEnd) {
  let start = triggerStart;
  while (start > 0) {
    const left = snippetsCodePointBefore(lineText, start);
    if (!left || snippetsIsWhitespaceChar(left)) break;
    start -= left.length;
  }
  let end = triggerEnd;
  while (end < lineText.length) {
    const right = snippetsCodePointAt(lineText, end);
    if (!right || snippetsIsWhitespaceChar(right)) break;
    end += right.length;
  }
  if (end <= start) return false;
  const token = lineText.slice(start, end);
  const first = Array.from(token)[0] || "";
  if (SNIPPETS_SIGIL_PREFIXES.has(first)) return true;
  return token.includes("/") || token.includes("://");
}

function snippetsLineLexicalVeto(lineText, triggerStart, triggerEnd) {
  if (snippetsOddUnescapedBackticks(lineText, triggerStart)) return true;
  if (snippetsIsInsidePair(lineText, triggerStart, triggerEnd, "[[", "]]")) return true;
  if (snippetsIsInsidePair(lineText, triggerStart, triggerEnd, "((", "))")) return true;
  if (snippetsIsInsideDataviewField(lineText, triggerStart, triggerEnd, "[", "]")) return true;
  if (snippetsIsInsideDataviewField(lineText, triggerStart, triggerEnd, "(", ")")) return true;
  if (snippetsIsInsideHtmlComment(lineText, triggerStart, triggerEnd)) return true;
  if (snippetsIsSyntaxSigilToken(lineText, triggerStart, triggerEnd)) return true;
  return false;
}

function snippetsNodeName(node) {
  if (!node) return "";
  if (node.type && typeof node.type.name === "string") return node.type.name;
  if (typeof node.name === "string") return node.name;
  return "";
}

function snippetsAncestorVetoes(node, skipTables, sasePayload) {
  let current = node;
  while (current) {
    const name = snippetsNodeName(current).toLowerCase();
    if (!name) {
      current = current.parent || null;
      continue;
    }
    for (const needle of SNIPPETS_AST_VETO_NEEDLES) {
      if (sasePayload && (needle === "code" || needle === "formatting-code")) continue;
      if (name.includes(needle)) return true;
    }
    if (skipTables && name.includes("table")) return true;
    current = current.parent || null;
  }
  return false;
}

function snippetsAstVetoes(context, pos) {
  if (pos == null || !Number.isFinite(pos)) return false;
  const syntaxTree = context && context.syntaxTree;
  const state = context && context.state;
  if (typeof syntaxTree !== "function" || !state) return false;
  let tree;
  try {
    tree = syntaxTree(state);
  } catch (error) {
    return false;
  }
  if (!tree || typeof tree.resolveInner !== "function") return false;
  try {
    const node = tree.resolveInner(pos, -1);
    return snippetsAncestorVetoes(node, context.skipTables !== false, context.sasePayload);
  } catch (error) {
    return false;
  }
}

function snippetsBankNormalizePath(path) {
  return String(path || "").replace(/\\/g, "/").replace(/^\.\//, "");
}

function snippetsBankMonthFromPath(path) {
  return /^bank\/(\d{4})-(\d{2})\.md$/i.test(snippetsBankNormalizePath(path));
}

function snippetsBankAmountLead(body) {
  let rest = String(body || "").replace(/^\s+/, "");
  if (rest.startsWith("**")) rest = rest.slice(2);
  if (rest.startsWith("+") || rest.startsWith("-")) rest = rest.slice(1);
  else if (rest.startsWith("−")) rest = rest.slice("−".length);
  return rest.startsWith("$");
}

function snippetsBankLineIsProtected(line) {
  if (typeof line !== "string") return false;
  if (line.startsWith(" ") || line.startsWith("\t")) return false;
  if (!line.startsWith("- ")) return false;
  const after = line.slice(2);
  if (after.startsWith("[")) {
    const closed = after.indexOf("]");
    if (closed < 0) return false;
    const body = after.slice(closed + 1).replace(/^\s+/, "");
    return snippetsBankAmountLead(body) || body.startsWith("$") || body === "";
  }
  return snippetsBankAmountLead(after);
}

function snippetsBankGuardTripped(context, lineText) {
  const path = context && context.path;
  const editor = context && context.editor;
  const app = context && context.app;
  const plugin = app && app.plugins && app.plugins.plugins && app.plugins.plugins["bob-ledger-tools"];
  if (plugin && typeof plugin.bankExpansionGuardTripped === "function") {
    try {
      return Boolean(plugin.bankExpansionGuardTripped(editor, path));
    } catch (error) {
      return false;
    }
  }
  if (!snippetsBankMonthFromPath(path)) return false;
  return snippetsBankLineIsProtected(lineText);
}

function snippetsDirectTabModeAllows(entry, settings) {
  const mode = settings && settings.directTabMode ? settings.directTabMode : "follow";
  if (mode === "off" || mode === "picker-only") return false;
  const denylist = Array.isArray(settings && settings.directTabDenylist)
    ? settings.directTabDenylist
    : [];
  if (denylist.includes(entry.trigger)) return false;
  if (mode === "suffix-and-allowlist") {
    if (entry.match === "suffix") return true;
    const allowlist = Array.isArray(settings.directTabAllowlist) ? settings.directTabAllowlist : [];
    return allowlist.includes(entry.trigger);
  }
  return entry.direct_tab !== false;
}

function snippetsMatchBoundaries(entry, lineText, triggerStart, triggerEnd) {
  if (entry.match === "word") {
    const left = snippetsCodePointBefore(lineText, triggerStart);
    const right = snippetsCodePointAt(lineText, triggerEnd);
    const prefix = lineText.slice(0, triggerStart);
    if (!snippetsWordLeftBoundaryAllows(left, prefix)) return false;
    if (!snippetsWordRightBoundaryAllows(right)) return false;
    return true;
  }
  if (entry.match === "suffix") {
    return snippetsSuffixBoundaryAllows(entry, lineText, triggerStart, triggerEnd);
  }
  return false;
}

function snippetsMultilineStandaloneAllows(entry, lineText, triggerStart, caretCh) {
  if (!entry.text || !entry.text.includes("\n")) return true;
  const linePrefix = lineText.slice(0, triggerStart);
  const lineSuffix = lineText.slice(caretCh);
  return /^[ \t]*$/.test(linePrefix) && lineSuffix === "";
}

function snippetsProseAllows(entry, lineText, triggerStart, triggerEnd, caretCh, context) {
  if (!snippetsMatchBoundaries(entry, lineText, triggerStart, triggerEnd)) return false;
  if (!snippetsMultilineStandaloneAllows(entry, lineText, triggerStart, caretCh)) return false;
  if (snippetsLineLexicalVeto(lineText, triggerStart, triggerEnd)) return false;
  const lineFrom = context && Number.isFinite(context.lineFrom) ? context.lineFrom : 0;
  const skipTables = !context || context.skipTables !== false;
  const astContext = {
    syntaxTree: context && context.syntaxTree,
    state: context && context.state,
    sasePayload: context && context.sasePayload,
    skipTables,
  };
  if (snippetsAstVetoes(astContext, lineFrom + triggerStart)) return false;
  if (snippetsAstVetoes(astContext, lineFrom + caretCh)) return false;
  if (snippetsBankGuardTripped(context, lineText)) return false;
  return true;
}

function snippetsResolveTriggerAt(snapshot, lineText, caretCh, context = {}) {
  if (!snapshot || typeof lineText !== "string") return null;
  if (!Number.isInteger(caretCh) || caretCh < 0 || caretCh > lineText.length) return null;
  const settings = Object.assign({}, snippetsDefaultSettings(), context.settings || {});
  if (settings.directTabMode === "off" || settings.directTabMode === "picker-only") return null;
  if (settings.directTabMode === "follow" && snapshot.tabMode === "off") return null;
  const maxLen = Math.min(snapshot.maxTriggerLen || 0, caretCh);
  if (maxLen <= 0) return null;
  const skipTables = settings.skipTables !== false && context.skipTables !== false;
  const resolvedContext = Object.assign({}, context, { settings, skipTables });
  let suffixMatched = false;
  for (let length = maxLen; length >= 1; length -= 1) {
    const triggerStart = caretCh - length;
    const slice = lineText.slice(triggerStart, caretCh);
    const word = snapshot.wordMap && snapshot.wordMap.get(slice);
    const suffix = (snapshot.suffixEntries || []).find((entry) => entry.trigger === slice);
    const entry = word || suffix;
    if (!entry) continue;
    const isSuffix = Boolean(suffix) && !word;
    if (isSuffix && suffixMatched) return null;
    if (isSuffix) suffixMatched = true;
    const allowed = snippetsProseAllows(entry, lineText, triggerStart, caretCh, caretCh, resolvedContext);
    const modeOk = snippetsDirectTabModeAllows(entry, settings);
    if (isSuffix && (!allowed || !modeOk)) return null;
    if (!allowed || !modeOk) continue;
    return {
      entry,
      triggerStart,
      triggerEnd: caretCh,
    };
  }
  return null;
}
