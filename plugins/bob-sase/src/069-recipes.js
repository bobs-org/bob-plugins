// `api.recipes`: paint and check recipe text that is in no note yet, such as
// the one Navigation Hotkeys composes on the Task Card.
let saseDrafts = 0;

// Card and diagnostic code reads a fence. This one is the whole text, so its
// offsets index the caller's string, CRLF included.
function saseRecipeFence(text) {
  const payloadStarts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) payloadStarts.push(i + 1);
  return { text, from: 0, payloadStarts, payloadLines: text.split(/\r?\n/) };
}

// One underline per character at most, and an error wins over a warning.
function saseIssueMarks(fence, issues) {
  const spans = saseDiagnosticSpans(fence, issues.map(({ from, to, severity }) => {
    const start = sasePosition(fence, from);
    const end = sasePosition(fence, to);
    return { range: { start, end }, severity: severity === "error" ? 1 : severity === "warning" ? 2 : 0 };
  }));
  const levels = new Uint8Array(fence.text.length);
  for (const { from, to, diagnostic } of spans) {
    for (let i = from; i < to; i++) levels[i] = Math.max(levels[i], 3 - diagnostic.severity);
  }
  return fence.payloadStarts.flatMap((start, line) => {
    const marks = [];
    const end = start + fence.payloadLines[line].length;
    for (let from = start, to; from < end; from = to) {
      to = from + 1;
      while (to < end && levels[to] === levels[from]) to++;
      if (!levels[from]) continue;
      const cls = "bob-sase-diagnostic bob-sase-" + (levels[from] === 2 ? "error" : "warning");
      marks.push({ line, from: from - start, to: to - start, cls });
    }
    return marks;
  });
}

// The card's own rows and token classes. No server takes part, so this also
// works on mobile and with the language server off.
function sasePaintRecipe(el, text, issues) {
  const fence = saseRecipeFence(String(text ?? ""));
  el.replaceChildren();
  el.classList.add("bob-sase-recipe");
  saseCardBody(el, fence, null, fence.payloadLines.length, saseIssueMarks(fence, issues ?? []));
}

// A server may point past the text. Keep that issue, because a caller can
// block a launch on it, and move it to the nearest character.
function saseIssueOffset(fence, position) {
  const { line, character } = position ?? {};
  if (line >= fence.payloadLines.length) return fence.text.length;
  if (!(line >= 0)) return 0;
  return fence.payloadStarts[line] + Math.min(Math.max(0, character || 0), fence.payloadLines[line].length);
}

function saseIssues(text, diagnostics) {
  const fence = saseRecipeFence(text);
  return diagnostics.filter(issue => issue?.severity === 1 || issue?.severity === 2).map(issue => {
    const from = saseIssueOffset(fence, issue.range?.start);
    return {
      from, to: Math.max(from, saseIssueOffset(fence, issue.range?.end)), code: issue.code ?? null,
      severity: issue.severity === 1 ? "error" : "warning", message: String(issue.message ?? ""),
    };
  });
}

// Ask the server that is already running. Without one the answer is
// `unavailable`: this never starts a process, and never rejects.
async function saseCheckRecipe(plugin, text, { project, signal } = {}) {
  const source = String(text ?? "");
  const docs = plugin.documents;
  let route = saseProjectLabel(project);
  while (docs) {
    if (docs.rejected.has(route)) route = null;
    // A colon can't be in a note's path, so no draft shares a note's URI. The
    // server answers a close with an empty list, so none is ever used twice.
    const uri = saseUri("bob-sase:draft-" + ++saseDrafts, 0, route);
    const diagnostics = await docs.client.draft(uri, source, signal);
    if (!diagnostics || signal?.aborted) break;
    if (!route || !diagnostics.some(issue => issue?.code === "invalid_virtual_project")) {
      return { state: "ok", issues: saseIssues(source, diagnostics) };
    }
    // As for a note: this server doesn't know the project, so ask without it.
    docs.rejected.add(route);
  }
  return { state: "unavailable", issues: [] };
}
