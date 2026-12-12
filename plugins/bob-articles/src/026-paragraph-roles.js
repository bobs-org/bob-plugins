// Keep this expression in sync with sase.sh tools/blog_import: published posts
// remove exactly these outline-trail lines before joining paragraph lines.
const ARTICLE_ZETTEL_RE = /^\s*→\s*\[\[[^\]\n]+\]\]\s*$/;
const ARTICLE_PARAGRAPH_RULE = "book";

function articleParagraphFence(line) {
  const match = String(line || "").match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
  if (!match || (match[1][0] === "`" && match[2].includes("`"))) return null;
  return { marker: match[1][0], length: match[1].length };
}

function articleParagraphFenceClose(line, fence) {
  if (!fence) return false;
  const marker = fence.marker === "`" ? "`" : "~";
  const match = String(line || "").match(/^ {0,3}(`+|~+)[ \t]*$/);
  return Boolean(match && match[1][0] === marker && match[1].length >= fence.length);
}

function articleParagraphIsBlank(line) {
  return /^[ \t]*$/.test(String(line || ""));
}

function articleParagraphIsAtxHeading(line) {
  return /^ {0,3}#{1,6}(?:[ \t]+|$)/.test(String(line || ""));
}

function articleParagraphIsSetext(line) {
  return /^ {0,3}(?:=+[ \t]*|-{3,}[ \t]*)$/.test(String(line || ""));
}

function articleParagraphIsThematicBreak(line) {
  return /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(String(line || ""));
}

function articleParagraphIsListStart(line) {
  return /^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]+|$)/.test(String(line || ""));
}

function articleParagraphIsQuoteStart(line) {
  return /^ {0,3}>/.test(String(line || ""));
}

function articleParagraphIsIndented(line) {
  return /^(?: {4,}|\t)/.test(String(line || ""));
}

function articleParagraphIsFootnote(line) {
  return /^ {0,3}\[\^[^\]]+\]:/.test(String(line || ""));
}

function articleParagraphIsTable(lines, index) {
  if (index + 1 >= lines.length || !String(lines[index] || "").includes("|")) return false;
  return /^ {0,3}\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)+\|?[ \t]*$/.test(lines[index + 1]);
}

function articleParagraphIsFigure(line) {
  return /^ {0,3}(?:(?:!\[\[[^\]]+\]\])|(?:!\[[^\]]*\]\([^)]*\))|(?:<img\b[^>]*\/?\s*>))[ \t]*$/i.test(String(line || ""));
}

function articleParagraphHtmlBlock(line) {
  return /^ {0,3}<(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|meta|nav|noframes|ol|optgroup|option|p|param|pre|script|search|section|style|summary|table|tbody|td|textarea|tfoot|th|thead|title|tr|track|ul)(?:[ \t/>]|$)/i.test(String(line || ""));
}

function articleParagraphHtmlBlockEnd(lines, start) {
  const match = String(lines[start] || "").match(/^ {0,3}<(pre|script|style|textarea)(?:[ \t/>]|$)/i);
  const close = match ? new RegExp(`</${match[1]}[ \t]*>`, "i") : null;
  let end = start + 1;
  while (end < lines.length) {
    const line = lines[end];
    end += 1;
    if (close ? close.test(line) : articleParagraphIsBlank(line)) break;
  }
  return end;
}

function articleParagraphCommentEnd(lines, start, marker, close) {
  let inside = true;
  let index = start;
  while (index < lines.length && inside) {
    const line = lines[index];
    if (marker === close) {
      const count = line.split(marker).length - 1;
      if ((index === start && count >= 2) || (index > start && count > 0)) inside = false;
    } else {
      const openAt = line.indexOf(marker);
      const closeAt = line.indexOf(close, openAt < 0 ? 0 : openAt + marker.length);
      if ((openAt >= 0 && closeAt >= 0) || closeAt >= 0) inside = false;
    }
    index += 1;
  }
  return index;
}

function articleParagraphRoles(text, options = {}) {
  const split = articleSplitText(text);
  const lines = split.lines.slice();
  const roles = new Map();
  if (!lines.length) return roles;
  if (lines[0].charCodeAt(0) === 0xfeff) lines[0] = lines[0].slice(1);

  const blocks = [];
  const pushBlock = (type, start, end, bodyLines = []) => {
    blocks.push({ type, start, end, bodyLines });
  };

  let index = 0;
  if (/^---[ \t]*$/.test(lines[0])) {
    let end = 1;
    while (end < lines.length && !/^(?:---|\.\.\.)[ \t]*$/.test(lines[end])) end += 1;
    if (end < lines.length) index = end + 1;
  }

  while (index < lines.length) {
    const line = lines[index];
    if (articleParagraphIsBlank(line)) {
      index += 1;
      continue;
    }

    if (ARTICLE_ZETTEL_RE.test(line)) {
      roles.set(index, "trail");
      pushBlock("transparent", index, index + 1);
      index += 1;
      continue;
    }

    if (line.includes("<!--")) {
      const end = articleParagraphCommentEnd(lines, index, "<!--", "-->");
      pushBlock("transparent", index, end);
      index = end;
      continue;
    }

    if (line.includes("%%")) {
      const end = articleParagraphCommentEnd(lines, index, "%%", "%%");
      pushBlock("transparent", index, end);
      index = end;
      continue;
    }

    const fence = articleParagraphFence(line);
    if (fence) {
      let end = index + 1;
      while (end < lines.length) {
        const closes = articleParagraphFenceClose(lines[end], fence);
        end += 1;
        if (closes) break;
      }
      pushBlock("break", index, end);
      index = end;
      continue;
    }

    if (/^ {0,3}\$\$/.test(line)) {
      let end = index + 1;
      if (!/\$\$.*\$\$/.test(line.slice(line.indexOf("$$") + 2))) {
        while (end < lines.length) {
          const closes = /^ {0,3}.*\$\$[ \t]*$/.test(lines[end]);
          end += 1;
          if (closes) break;
        }
      }
      pushBlock("break", index, end);
      index = end;
      continue;
    }

    if (articleParagraphIsFootnote(line)) {
      let end = index + 1;
      while (end < lines.length && (articleParagraphIsIndented(lines[end]) || articleParagraphIsBlank(lines[end]))) {
        if (articleParagraphIsBlank(lines[end]) && !articleParagraphIsIndented(lines[end + 1] || "")) break;
        end += 1;
      }
      pushBlock("transparent", index, end);
      index = end;
      continue;
    }

    if (articleParagraphIsFigure(line)) {
      roles.set(index, "figure");
      pushBlock("figure", index, index + 1);
      index += 1;
      continue;
    }

    if (articleParagraphIsAtxHeading(line) || articleParagraphIsSetext(line) || articleParagraphIsThematicBreak(line)) {
      pushBlock("break", index, index + 1);
      index += 1;
      continue;
    }

    if (articleParagraphIsListStart(line) || articleParagraphIsQuoteStart(line)) {
      const kind = articleParagraphIsListStart(line) ? "list" : "quote";
      let end = index + 1;
      while (end < lines.length && !articleParagraphIsBlank(lines[end])) {
        if (articleParagraphIsAtxHeading(lines[end]) || articleParagraphIsThematicBreak(lines[end])) break;
        end += 1;
      }
      pushBlock(kind, index, end);
      index = end;
      continue;
    }

    if (articleParagraphIsTable(lines, index)) {
      let end = index + 2;
      while (end < lines.length && !articleParagraphIsBlank(lines[end]) && String(lines[end]).includes("|")) end += 1;
      pushBlock("break", index, end);
      index = end;
      continue;
    }

    if (articleParagraphHtmlBlock(line)) {
      const end = articleParagraphHtmlBlockEnd(lines, index);
      pushBlock("break", index, end);
      index = end;
      continue;
    }

    if (articleParagraphIsIndented(line)) {
      let end = index + 1;
      while (end < lines.length && (articleParagraphIsIndented(lines[end]) || articleParagraphIsBlank(lines[end]))) {
        if (articleParagraphIsBlank(lines[end]) && !articleParagraphIsIndented(lines[end + 1] || "")) break;
        end += 1;
      }
      pushBlock("break", index, end);
      index = end;
      continue;
    }

    if (line.trim() === "TODO") {
      pushBlock("todo", index, index + 1);
      index += 1;
      continue;
    }

    const bodyLines = [];
    let end = index;
    while (end < lines.length && !articleParagraphIsBlank(lines[end])) {
      const current = lines[end];
      if (end > index && articleParagraphIsSetext(current)) {
        pushBlock("break", index, end + 1);
        end += 1;
        break;
      }
      if (ARTICLE_ZETTEL_RE.test(current)) {
        roles.set(end, "trail");
        end += 1;
        continue;
      }
      if (end > index && !articleParagraphIsIndented(current) && (
        articleParagraphIsAtxHeading(current) || articleParagraphIsThematicBreak(current) ||
        articleParagraphFence(current) || /^ {0,3}\$\$/.test(current) || current.includes("<!--") ||
        current.includes("%%") || articleParagraphIsFootnote(current) || articleParagraphIsFigure(current) ||
        articleParagraphIsListStart(current) || articleParagraphIsQuoteStart(current) ||
        articleParagraphIsTable(lines, end) || articleParagraphHtmlBlock(current) || current.trim() === "TODO"
      )) break;
      bodyLines.push(end);
      end += 1;
    }
    if (end === index) end += 1;
    if (!blocks.length || blocks[blocks.length - 1].start !== index) {
      if (bodyLines.length) pushBlock("paragraph", index, end, bodyLines);
      else pushBlock("transparent", index, end);
    }
    index = end;
  }

  let previousWasParagraph = false;
  for (const block of blocks) {
    if (block.type === "transparent") continue;
    if (block.type === "paragraph") {
      const indent = ARTICLE_PARAGRAPH_RULE === "indent_all" || previousWasParagraph;
      const first = block.bodyLines[0];
      if (Number.isInteger(first)) roles.set(first, indent ? "indent" : "flush");
      for (const lineIndex of block.bodyLines) {
        if (lineIndex !== first && !roles.has(lineIndex)) roles.set(lineIndex, "joined");
      }
      previousWasParagraph = true;
      continue;
    }
    previousWasParagraph = false;
  }
  return roles;
}

