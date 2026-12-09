// Presentation helpers for stored numbered Track Card headings. Keep the
// token classifier shared with the track Outline cabinet and the editor surface.
function trackCardSecnoSourceRows(sourceText, frontmatter) {
  try {
    const lines = String(sourceText || "").split(/\r?\n/);
    const headings = [];
    const links = [];
    let fenceChar = "";
    let fenceSize = 0;
    for (let line = 0; line < lines.length; line += 1) {
      const text = lines[line];
      if (fenceChar) {
        const close = new RegExp(`^ {0,3}${fenceChar}{${fenceSize},}[ \\t]*$`).test(text);
        if (close) {
          fenceChar = "";
          fenceSize = 0;
        }
        continue;
      }
      const fence = /^ {0,3}(`{3,}|~{3,})/.exec(text);
      if (fence) {
        fenceChar = fence[1][0];
        fenceSize = fence[1].length;
        continue;
      }
      const heading = /^( {0,3})(#{2,6})[ \t]+(.*)$/.exec(text);
      if (heading) {
        const value = heading[3].replace(/[ \t]+#+[ \t]*$/, "").trim();
        if (value) headings.push({
          level: heading[2].length,
          heading: value,
          position: { start: { line } },
        });
      }
      const wikilink = /\[\[([^\]]+)\]\]/g;
      let match;
      while ((match = wikilink.exec(text)) !== null) {
        const [target, ...display] = match[1].split("|");
        links.push({
          link: target,
          displayText: display.length ? display.join("|").trim() : "",
          position: { start: { line, col: match.index } },
        });
      }
    }
    return typeof trackCardMemberRows === "function"
      ? trackCardMemberRows(headings, links, frontmatter)
      : [];
  } catch (_) {
    return [];
  }
}

function trackCardSecnoTextRange(text, expected) {
  try {
    const source = String(text || "");
    const leading = /^[ \t]*/.exec(source)?.[0] || "";
    const token = trackCardSectionNumber(source.slice(leading.length));
    if (!token || (expected != null && token !== expected)) return null;
    return { from: leading.length, to: leading.length + token.length, token };
  } catch (_) {
    return null;
  }
}

function trackCardSecnoMarkdownRange(lineText, expected) {
  try {
    const line = String(lineText || "");
    const heading = /^( {0,3}#{2,6}[ \t]+)(.*)$/.exec(line);
    if (!heading) return null;
    const title = heading[2].replace(/[ \t]+#+[ \t]*$/, "");
    const range = trackCardSecnoTextRange(title, expected);
    return range ? { ...range, from: heading[1].length + range.from, to: heading[1].length + range.to } : null;
  } catch (_) {
    return null;
  }
}

function trackCardSecnoRangesFromSource(sourceText, frontmatter) {
  try {
    if (!trackCardNumberingEnabled(frontmatter)) return [];
    const lines = String(sourceText || "").split(/\r?\n/);
    return trackCardSecnoSourceRows(sourceText, frontmatter)
      .filter((row) => Number.isInteger(row.line) && row.number)
      .map((row) => {
        const range = trackCardSecnoMarkdownRange(lines[row.line], row.number);
        return range ? { line: row.line, ...range, title: row.title, kind: row.kind } : null;
      })
      .filter(Boolean);
  } catch (_) {
    return [];
  }
}

function trackCardSecnoFirstTextNode(node) {
  if (!node) return null;
  if (node.nodeType === 3 || node.nodeName === "#text") {
    return typeof node.nodeValue === "string" && node.nodeValue.length ? node : null;
  }
  const tag = String(node.tagName || node.nodeName || "").toLowerCase();
  if (tag === "code" || tag === "pre") return null;
  const children = node.childNodes || [];
  for (let index = 0; index < children.length; index += 1) {
    const found = trackCardSecnoFirstTextNode(children[index]);
    if (found) return found;
  }
  return null;
}

function trackCardSecnoWrapHeading(heading, token, documentRef = null) {
  try {
    if (!heading || !token) return false;
    if (typeof heading.querySelector === "function" && heading.querySelector(".bob-track-secno")) return false;
    const textNode = trackCardSecnoFirstTextNode(heading);
    if (!textNode) return false;
    const value = String(textNode.nodeValue || "");
    const range = trackCardSecnoTextRange(value, token);
    if (!range) return false;
    const doc = documentRef || heading.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!doc || typeof doc.createElement !== "function" || typeof doc.createTextNode !== "function") return false;
    const parent = textNode.parentNode || heading;
    if (!parent || typeof parent.insertBefore !== "function" || typeof parent.removeChild !== "function") return false;
    const span = doc.createElement("span");
    span.className = "bob-track-secno";
    span.appendChild(doc.createTextNode(value.slice(range.from, range.to)));
    const parts = [];
    if (range.from > 0) parts.push(doc.createTextNode(value.slice(0, range.from)));
    parts.push(span);
    if (range.to < value.length) parts.push(doc.createTextNode(value.slice(range.to)));
    for (const part of parts) parent.insertBefore(part, textNode);
    parent.removeChild(textNode);
    return true;
  } catch (_) {
    return false;
  }
}

function trackCardSecnoUnwrap(root) {
  let count = 0;
  try {
    for (const span of Array.from(root?.querySelectorAll?.(".bob-track-secno") || [])) {
      const parent = span.parentNode;
      if (!parent || typeof parent.insertBefore !== "function" || typeof parent.removeChild !== "function") continue;
      while (span.firstChild) parent.insertBefore(span.firstChild, span);
      parent.removeChild(span);
      count += 1;
    }
  } catch (_) {}
  return count;
}
