// --- Agent Log marks: entry heads, logged SASE blocks, and quiet links ------
// The `🤖 **AGENT LOG**` at the end of a task keeps its finished agent runs
// (bob-cli `docs/task-anatomy.md`, "Agent Log"). The anatomy forest gives its
// rows their roles; this file reads what an entry says. bob-cli
// `src/native/agent_log.rs` owns the format, and only Bob writes entries.
// A line there that is no entry, such as one typed by hand, keeps its tick but
// is no run. Pure and synchronous; never throws.

const AGENT_LOG_RESULTS = Object.freeze({
  "✓ Done": "done",
  "◐ Partial": "partial",
  "⊘ Declined": "declined",
  "✕ Failed": "failed",
  "⊘ Stopped": "stopped",
});
const AGENT_LOG_HEAD_RE = new RegExp(
  `^([ \\t]*(?:[-*+]|\\d+[.)])[ \\t]+\\*(\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2})\\* — )(${Object.keys(AGENT_LOG_RESULTS).join("|")}) · `,
  "u",
);
const AGENT_LOG_RESULT_CLASS = "bob-agent-log-result";
const AGENT_LOG_RESULT_ATTR = "data-bob-agent-log-result";
const AGENT_LOG_HEADER_RE = /^\s*(?:🤖\s+)?agent log:?\s*$/iu;

// `agent_log::parse_entry_head`: the result of an entry's first line and its
// line-relative range, or null for any other line.
function agentLogEntryHead(line, folder) {
  try {
    const text = String(line == null ? "" : line).trimEnd();
    const match = AGENT_LOG_HEAD_RE.exec(text);
    if (!match || !stampParseInside(match[2])) return null;
    const rest = text.slice(match[0].length);
    const link = agentLinkTokens(rest, folder)[0];
    if (!link || link.start !== 0) return null;
    const after = rest.slice(link.end);
    if (after !== "" && !after.startsWith(" · ")) return null;
    const from = match[1].length;
    return Object.freeze({ result: AGENT_LOG_RESULTS[match[3]], label: match[3], from, to: from + match[3].length });
  } catch (error) {
    return null;
  }
}

function agentLogIsEntryRow(row) {
  return Boolean(row) && row.role === "log-entry" && row.kind === "agent";
}

// The forest's rows for painting: a run's row also carries its `run`, and the
// lines of a logged SASE block get rows of their own. That block is history. It
// isn't in the forest, because it is never the task's recipe.
function agentLogMarkRows(rows, note) {
  try {
    if (!note || !note.markdown || !rows.some(agentLogIsEntryRow)) return rows;
    const headers = new Set(rows.filter((row) => row.role === "log-header" && row.kind === "agent")
      .map((row) => row.lineIndex));
    const { parents, fences } = note.markdown;
    const marked = rows.map((row) => {
      const run = agentLogIsEntryRow(row) && headers.has(parents[row.lineIndex])
        ? agentLogEntryHead(note.texts[row.lineIndex])
        : null;
      return run ? { ...row, run } : row;
    });
    const byLine = new Map(marked.map((row) => [row.lineIndex, row]));
    for (const fence of fences) {
      const entry = byLine.get(parents[fence.openIndex]);
      if (!agentLogIsEntryRow(entry) || !taskSaseInfoIsSase(fence.info)) continue;
      const row = (lineIndex, role) => ({
        ...entry, run: undefined, line: lineIndex + 1, lineIndex, role, kind: "logged", depth: entry.depth + 1, fence,
      });
      marked.push(row(fence.openIndex, "sase-block"));
      for (let at = fence.openIndex + 1; at < fence.endIndex; at += 1) marked.push(row(at, "log-code"));
    }
    return marked.sort((a, b) => a.lineIndex - b.lineIndex);
  } catch (error) {
    return rows;
  }
}

// Whether a line of a CodeMirror document sits in an Agent Log.
function agentLogOwnsLine(doc, lineIndex) {
  try {
    const model = taskAnatomyMarkModelForDoc(doc);
    return Boolean(model) && agentLogIsEntryRow(model.byLine.get(lineIndex));
  } catch (error) {
    return false;
  }
}

// The same for a rendered list item, read from the DOM so that it also holds
// in embeds and hover previews, which have no source section.
function agentLogOwnsItem(item) {
  try {
    let node = item && item.parentNode;
    for (let guard = 0; node && guard < 40; guard += 1) {
      if (String(node.tagName || "").toUpperCase() === "LI") {
        let text = "";
        let strong = false;
        for (const child of node.childNodes || []) {
          const tag = String(child.tagName || "").toUpperCase();
          if (tag === "UL" || tag === "OL") continue;
          strong = strong || tag === "STRONG" || Boolean(child.querySelector && child.querySelector("strong"));
          text += String(child.nodeType === 3 ? child.nodeValue : child.textContent || "");
        }
        if (strong && AGENT_LOG_HEADER_RE.test(text)) return true;
      }
      node = node.parentNode;
    }
    return false;
  } catch (error) {
    return false;
  }
}

// The opener line of a rendered `code` that has no source line of its own: the
// logged block of the entry it sits in. Null in any other list item.
function agentLogRenderedFence(code, byLine, lineOf) {
  const item = code.closest("li");
  const entry = item && lineOf(item);
  if (!entry || !agentLogIsEntryRow(byLine.get(entry.lineIndex))) return null;
  for (let at = entry.lineIndex + 1; byLine.has(at); at += 1) {
    const row = byLine.get(at);
    if (row.role === "sase-block" && row.kind === "logged") return { lineIndex: at };
    if (row.depth <= byLine.get(entry.lineIndex).depth) return null;
  }
  return null;
}

// Reading view: wrap the result word of an entry, so CSS can tint it. The
// date marks have already split the text around the stamp and the dash.
function agentLogWrapResult(li, run) {
  try {
    const host = li.querySelector(":scope > p") || li;
    for (const node of [...host.childNodes]) {
      const tag = String(node.tagName || "").toUpperCase();
      if (tag === "A" || tag === "UL" || tag === "OL") return false;
      if (node.nodeType !== 3) continue;
      const at = String(node.nodeValue || "").indexOf(run.label);
      if (at === -1) continue;
      const word = at > 0 ? node.splitText(at) : node;
      word.splitText(run.label.length);
      const span = li.ownerDocument.createElement("span");
      span.setAttribute("class", AGENT_LOG_RESULT_CLASS);
      span.setAttribute(AGENT_LOG_RESULT_ATTR, run.result);
      word.parentNode.insertBefore(span, word);
      span.appendChild(word);
      return true;
    }
    return false;
  } catch (error) {
    return false;
  }
}
