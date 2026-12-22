// --- Gmail task wires: which mail notes a task row belongs to --------------
// Owned by bob-cli `docs/mail-link-marks.md`. Pure: the caller injects the
// link resolver, nothing here reads the vault, and no helper throws.
//
// A row is wired to a mail note by a wikilink on the row itself or by a
// direct child bullet holding nothing but that link. Embeds, inline code,
// struck links, prose mentions, nested bullets and checkbox children never
// wire. This mirrors the predicate half of the mail-close twin in
// bob-navigation-hotkeys (`061-mail-close-model-twin.js`); both run the
// `P-*` vectors in bob-cli `tests/fixtures/mail_close/vectors.json`.

const GMAIL_TASK_LIST_ITEM_RE = /^\s*(?:[-+*]|\d+[.)])[ \t]+/;
const GMAIL_TASK_FENCE_HINT_RE = /`{3}|~{3}/;

// `[start, end)` of every `~~struck~~` span in already-masked text.
function gmailTaskStruckRanges(visible) {
  const ranges = [];
  const matcher = /~~(?=\S)[\s\S]*?~~/g;
  let match = matcher.exec(visible);
  while (match !== null) {
    ranges.push([match.index, match.index + match[0].length]);
    match = matcher.exec(visible);
  }
  return ranges;
}

// The wikilink tokens on a task row that may wire it, in order.
function gmailTaskRowTokens(line) {
  try {
    const text = String(line || "");
    const tokens = mailLinkMarkTokens(text);
    if (!tokens.length || text.indexOf("~~") === -1) return tokens;
    const struck = gmailTaskStruckRanges(blockMarkMaskInlineCode(text));
    return tokens.filter(
      (token) => !struck.some(([start, end]) => token.start >= start && token.end <= end),
    );
  } catch (error) {
    return Object.freeze([]);
  }
}

// The one link token of a link-only child bullet, or null.
function gmailTaskLinkOnlyToken(line) {
  try {
    const text = String(line || "");
    if (text.indexOf("[[") === -1 || !GMAIL_TASK_LIST_ITEM_RE.test(text)) return null;
    const visible = blockMarkMaskInlineCode(text);
    const body = visible.replace(GMAIL_TASK_LIST_ITEM_RE, "").trim();
    if (!/^\[\[[^\]]+\]\]$/.test(body)) return null;
    return mailLinkMarkTokens(text)[0] || null;
  } catch (error) {
    return null;
  }
}

// The direct children among `children`: the shallowest list items.
function gmailTaskDirectChildren(children) {
  const items = (Array.isArray(children) ? children : [])
    .map((child) => String(child || ""))
    .filter((child) => GMAIL_TASK_LIST_ITEM_RE.test(child));
  let direct = Infinity;
  for (const child of items) direct = Math.min(direct, gmailOpenHintIndent(child));
  return items.filter((child) => gmailOpenHintIndent(child) === direct);
}

// The direct link-only child bullets below `lines[lineIndex]`. `fenced` is
// the note's fenced-line set when the caller has one; without it the block
// is checked only if it holds a fence marker, so the usual row costs one
// short scan.
function gmailTaskLinkChildren(lines, lineIndex, fenced) {
  try {
    if (!Array.isArray(lines) || !Number.isInteger(lineIndex) || lineIndex < 0) return [];
    const parent = String(lines[lineIndex] || "");
    const parentIndent = gmailOpenHintIndent(parent);
    let hidden = fenced instanceof Set ? fenced : null;
    let offset = 0;
    const block = [];
    let sawFence = false;
    let sawLink = false;
    for (let index = lineIndex + 1; index < lines.length; index += 1) {
      const text = String(lines[index] || "");
      if (!text.trim()) continue;
      if (gmailOpenHintIndent(text) <= parentIndent) break;
      if (!sawFence && GMAIL_TASK_FENCE_HINT_RE.test(text)) sawFence = true;
      if (!sawLink && text.indexOf("[[") !== -1) sawLink = true;
      block.push({ index, text });
    }
    if (!sawLink) return [];
    if (!hidden && sawFence) {
      offset = lineIndex;
      const last = block[block.length - 1].index;
      const slice = lines.slice(lineIndex, last + 1).map((line) => String(line || ""));
      hidden = taskMarkdownIndex(slice, "#task", 0).fenced;
    }
    const visible = block
      .filter(({ index }) => !(hidden && hidden.has(index - offset)))
      .map(({ text }) => text);
    return gmailTaskDirectChildren(visible).filter((child) => gmailTaskLinkOnlyToken(child));
  } catch (error) {
    return [];
  }
}

// True when a bare `[[name]]` could mean more than one note. Navigation and
// `bob gmail sync` both refuse such a link instead of guessing.
function gmailTaskBareTargetIsAmbiguous(target, files) {
  try {
    const name = String(target || "").trim();
    if (!name || name.indexOf("/") !== -1 || !Array.isArray(files)) return false;
    const wanted = name.replace(/\.md$/i, "").toLowerCase();
    let found = 0;
    for (const file of files) {
      const path = String(file && file.path || "");
      const base = path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "").toLowerCase();
      if (base === wanted && (found += 1) > 1) return true;
    }
    return false;
  } catch (error) {
    return false;
  }
}

// The ordered, de-duplicated mail notes wired to one task row: links on the
// row first, then its direct link-only child bullets. `resolve(target,
// token)` answers `{ path, frontmatter }` or null; `token` is null for a
// child. Each wire is `{ path, source, start, end, facts }`, where a "line"
// wire's offsets locate its link on the row. Closed rows wire too, so the
// caller owns the open-status check. Never throws.
function gmailTaskWires(line, children, resolve) {
  try {
    const text = String(line || "");
    if (typeof resolve !== "function" || freshnessManagedTaskStatus(text) === null) {
      return Object.freeze([]);
    }
    const wires = [];
    const seen = new Set();
    const push = (target, source, token) => {
      try {
        const resolved = resolve(target, token);
        const path = resolved && typeof resolved.path === "string" ? resolved.path : "";
        if (!path || seen.has(path)) return;
        const facts = mailNoteFactsFromFrontmatter(resolved.frontmatter);
        if (!facts) return;
        seen.add(path);
        wires.push(Object.freeze({
          path,
          source,
          start: token ? token.start : -1,
          end: token ? token.end : -1,
          facts,
        }));
      } catch (error) {
        // One unreadable link never hides the others.
      }
    };
    for (const token of gmailTaskRowTokens(text)) push(token.pathPart, "line", token);
    for (const child of gmailTaskDirectChildren(children)) {
      const token = gmailTaskLinkOnlyToken(child);
      if (token) push(token.pathPart, "child", null);
    }
    return Object.freeze(wires);
  } catch (error) {
    return Object.freeze([]);
  }
}

// The first wire whose thread has a reply newer than the row's
// confirmation, or null. The reply badge and the status-bar pill both ask
// this, so the pill never counts a reply the row does not show.
function gmailTaskReplyWire(line, wires, today) {
  try {
    for (const wire of Array.isArray(wires) ? wires : []) {
      if (wire && mailReplyBadgeShouldShow(line, wire.facts, today)) return wire;
    }
    return null;
  } catch (error) {
    return null;
  }
}
