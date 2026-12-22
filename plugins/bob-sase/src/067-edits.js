// The server sends numeric LSP tabstops and placeholder defaults. Work in
// JS string offsets throughout, including after inserting continuation indents.
function saseSnippet(source, prefix, snippet = true) {
  let text = "";
  const stops = [];
  const append = part => { text += part.replace(/\r?\n/g, "\n" + prefix); };
  if (!snippet) append(source);
  else {
    const pattern = /\\([\\$}])|\$(?:(\d+)|\{(\d+)(?::((?:\\.|[^}\\])*))?\})/g;
    let last = 0;
    for (const match of source.matchAll(pattern)) {
      append(source.slice(last, match.index));
      last = match.index + match[0].length;
      if (match[1]) {
        append(match[1]);
        continue;
      }
      const from = text.length;
      append((match[4] || "").replace(/\\([\\$}])/g, "$1"));
      stops.push({ number: Number(match[2] ?? match[3]), from, to: text.length });
    }
    append(source.slice(last));
  }
  if (!stops.some(stop => stop.number === 0)) {
    stops.push({ number: 0, from: text.length, to: text.length });
  }
  stops.sort((a, b) => (a.number || Infinity) - (b.number || Infinity));
  return { text, stops };
}

// One undo takes back exactly this edit, not the typing around it.
function saseIsolated() {
  return requireOptionalNodeModule("@codemirror/commands")?.isolateHistory?.of("full");
}

// Reject an entire edit set if any range crosses a virtual document
// boundary or overlaps a sibling edit. CM6 consumes original coordinates.
function saseEdits(fence, edits, snippet = false) {
  if (!Array.isArray(edits) || !edits.length) return null;
  const changes = [];
  let stops;
  for (const edit of edits) {
    const range = edit?.range ?? edit?.replace;
    if (!range?.start || !range.end || typeof edit.newText !== "string") return null;
    const from = saseOffset(fence, range.start);
    const to = saseOffset(fence, range.end);
    if (from == null || to == null || to < from) return null;
    const parsed = saseSnippet(edit.newText, fence.contentPrefix, snippet && !changes.length);
    if (!changes.length) stops = parsed.stops;
    changes.push({ from, to, insert: parsed.text });
  }
  const main = changes[0];
  changes.sort((a, b) => a.from - b.from || a.to - b.to);
  let offset = main.from;
  for (let i = 0; i < changes.length; i++) {
    const edit = changes[i];
    if (i && edit.from < changes[i - 1].to) return null;
    if (edit !== main && edit.to <= main.from) offset += edit.insert.length - (edit.to - edit.from);
  }
  return {
    changes,
    stops: stops.map(({ from, to }) => ({ anchor: offset + from, head: offset + to })),
  };
}

function saseCompletionEdits(fence, position, item) {
  const main = item.textEdit ?? {
    range: { start: position, end: position },
    newText: item.insertText ?? item.label,
  };
  const additional = item.additionalTextEdits ?? [];
  if (!Array.isArray(additional)) return null;
  return saseEdits(fence, [main, ...additional], item.insertTextFormat === 2);
}

function saseQuickFixes(fence, document, actions) {
  const fixes = [];
  for (const action of actions || []) {
    if (!action?.title || action.disabled || !/^quickfix(?:\.|$)/.test(action.kind)) continue;
    const { changes, documentChanges } = action.edit || {};
    let edits;
    if (Array.isArray(documentChanges) && !changes) {
      if (!documentChanges.every(change => change?.textDocument?.uri === document.uri &&
          (change.textDocument.version == null || change.textDocument.version === document.version) &&
          Array.isArray(change.edits))) continue;
      edits = documentChanges.flatMap(change => change.edits);
    } else if (changes && !documentChanges && Object.keys(changes).length === 1) {
      edits = changes[document.uri];
    }
    const mapped = saseEdits(fence, edits);
    if (mapped) fixes.push({ label: action.title, preselect: action.isPreferred, mapped });
  }
  return fixes;
}

function saseIssuesAt(fence, diagnostics, pos) {
  return (diagnostics || []).filter(issue => {
    const { start, end } = issue?.range || {};
    if (!start || !end) return false;
    const from = saseOffset(fence, start);
    const to = saseOffset(fence, end);
    if (from == null || to == null) return false;
    if (from !== to) return from <= pos && pos < to;
    // Point errors are painted on a neighboring character at end of line.
    return pos === from || saseDiagnosticSpans(fence, [issue]).some(span => span.from <= pos && pos < span.to);
  });
}

function saseCompletionKey(event, open, snippet) {
  if (event.isComposing || event.metaKey || event.altKey || event.shiftKey) return null;
  const key = event.key;
  if (event.ctrlKey && (key === " " || event.code === "Space")) return "complete";
  if (!open) return snippet && !event.ctrlKey && key === "Tab" ? "advance" : null;
  if (event.ctrlKey) {
    if (key === "[") return "dismiss";
    if (key === "n") return "next";
    if (key === "p") return "previous";
  } else {
    if (key === "Escape") return "dismiss";
    if (key === "ArrowDown") return "next";
    if (key === "ArrowUp") return "previous";
    if (key === "Tab" || key === "Enter") return "accept";
  }
  return null;
}
