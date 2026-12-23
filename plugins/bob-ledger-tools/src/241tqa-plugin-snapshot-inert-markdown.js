// Inert Markdown for kept bytes. A kept version is a record, not a live note,
// so the version sheet never hands it to Obsidian's renderer: this builds the
// page from text nodes alone. No Dataview query runs (a query shows as its
// code), a task is a glyph with no checkbox to toggle, an embed is a labelled
// placeholder rather than the live note, and a link shows its text exactly as
// written: nothing resolves, navigates, or rewrites it.
//
// A long document, such as a plan, reads better with more layout. Those rules
// are options, off by default; SNAPSHOT_INERT_DOCUMENT in 241tqaa names them.
const SNAPSHOT_INERT_TASKS = Object.freeze({
  " ": ["☐", "open task"],
  x: ["☑", "done task"],
  X: ["☑", "done task"],
  "/": ["◐", "task in progress"],
  "-": ["⊘", "cancelled task"],
  ">": ["↷", "deferred task"],
});
// Fenced languages that run a query or script when Obsidian renders them.
const SNAPSHOT_INERT_QUERY_LANGUAGES = Object.freeze(["dataview", "dataviewjs", "query", "tasks", "base"]);
const SNAPSHOT_INERT_INLINE = new RegExp([
  "(`+)([^`]|[^`][\\s\\S]*?[^`])\\1(?!`)", // 1-2 inline code (and inline Dataview)
  "!\\[\\[([^\\]\\n]+)\\]\\]", // 3 wiki embed
  "!\\[([^\\]\\n]*)\\]\\(([^)\\n]*)\\)", // 4-5 Markdown embed
  "\\[\\[([^\\]\\n]+)\\]\\]", // 6 wikilink
  "\\[([^\\]\\n]+)\\]\\(([^)\\n]+)\\)", // 7-8 Markdown link
  "\\*\\*([^*\\n]+?)\\*\\*", // 9 bold
  "__([^_\\n]+?)__", // 10 bold
  "~~([^~\\n]+?)~~", // 11 strike
  "==([^=\\n]+?)==", // 12 highlight
  "\\*([^*\\s][^*\\n]*?)\\*", // 13 italic
  "(?<![\\w])_([^_\\s][^_\\n]*?)_(?![\\w])", // 14 italic
].join("|"), "g");

function snapshotInertEl(doc, tag, cls, text = "") {
  const node = doc.createElement(tag);
  if (cls) node.className = cls;
  if (text) node.appendChild(doc.createTextNode(String(text)));
  return node;
}

function snapshotInertSplitFrontmatter(text) {
  const normalized = String(text ?? "").replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  const match = /^---\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(normalized);
  if (!match) return { frontmatter: "", body: normalized };
  return { frontmatter: match[1], body: normalized.slice(match[0].length) };
}

// `target|alias` reads as the alias, else as the target as written.
function snapshotInertLinkText(inner) {
  const [target, ...alias] = String(inner).split("|");
  const shown = alias.join("|").trim();
  return shown || target.trim();
}

function snapshotInertAppendInline(doc, parent, text, options = {}) {
  const source = String(text ?? "");
  // A fresh scanner per call: emphasis recurses into its own text.
  const pattern = new RegExp((options.keepText ? SNAPSHOT_INERT_INLINE_STRICT : SNAPSHOT_INERT_INLINE).source, "g");
  let at = 0;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    if (match.index > at) parent.appendChild(doc.createTextNode(source.slice(at, match.index)));
    at = match.index + match[0].length;
    if (match[2] !== undefined) {
      parent.appendChild(snapshotInertEl(doc, "code", "bob-snapshot-inert-code", options.keepText ? snapshotInertCodeText(match[2]) : match[2]));
    } else if (match[15] !== undefined) {
      parent.appendChild(doc.createTextNode(match[15]));
    } else if (match[3] !== undefined || match[4] !== undefined) {
      if (options.neutral) {
        snapshotInertAppendTargeted(doc, parent, match, options);
        continue;
      }
      const name = match[3] !== undefined ? snapshotInertLinkText(match[3]) : (match[4] || match[5] || "image");
      const embed = snapshotInertEl(doc, "span", "bob-snapshot-inert-embed", `⧉ ${name}`);
      embed.setAttribute("title", `Embedded ${match[0]} — not shown live in a kept version`);
      embed.setAttribute("data-inert", "embed");
      parent.appendChild(embed);
    } else if (match[6] !== undefined || match[7] !== undefined) {
      if (options.neutral) {
        snapshotInertAppendTargeted(doc, parent, match, options);
        continue;
      }
      const wiki = match[6] !== undefined;
      const link = snapshotInertEl(doc, "span", "bob-snapshot-inert-link", wiki ? snapshotInertLinkText(match[6]) : match[7]);
      link.setAttribute("title", wiki ? match[0] : match[8]);
      link.setAttribute("data-inert", "link");
      parent.appendChild(link);
    } else {
      const inner = match[9] ?? match[10] ?? match[11] ?? match[12] ?? match[13] ?? match[14];
      const tag = match[9] !== undefined || match[10] !== undefined ? "strong"
        : match[11] !== undefined ? "del" : match[12] !== undefined ? "mark" : "em";
      const node = snapshotInertEl(doc, tag, "");
      snapshotInertAppendInline(doc, node, inner, options);
      parent.appendChild(node);
    }
  }
  if (at < source.length) parent.appendChild(doc.createTextNode(source.slice(at)));
  return parent;
}

// Obsidian hides a trailing block id in reading view; so does this page.
function snapshotInertLine(line, options = {}) {
  return options.keepText ? String(line) : String(line).replace(/\s+\^[A-Za-z0-9-]+\s*$/, "");
}

function snapshotInertAppendLines(doc, parent, lines, options = {}) {
  if (options.join) return snapshotInertAppendJoined(doc, parent, lines, options);
  lines.forEach((line, index) => {
    if (index) parent.appendChild(doc.createElement("br"));
    snapshotInertAppendInline(doc, parent, snapshotInertLine(line, options), options);
  });
  return parent;
}

function snapshotInertIndent(text) {
  let width = 0;
  for (const char of String(text)) width += char === "\t" ? 4 : 1;
  return width;
}

function snapshotInertCodeBlock(doc, info, lines, options = {}) {
  const language = String(info || "").trim().split(/\s+/)[0].toLowerCase();
  const block = snapshotInertEl(doc, "div", "bob-snapshot-inert-fence");
  if (SNAPSHOT_INERT_QUERY_LANGUAGES.includes(language)) {
    block.classList?.add?.("is-query");
    block.appendChild(snapshotInertEl(doc, "p", "bob-snapshot-inert-caption",
      options.neutral ? `${language} · shown as text, not run` : `${language} query · not run in a kept version`));
  }
  const pre = snapshotInertEl(doc, "pre", "bob-snapshot-inert-pre");
  const code = snapshotInertEl(doc, "code", "", lines.join("\n"));
  if (language && !options.neutral) code.setAttribute("data-language", language);
  pre.appendChild(code);
  block.appendChild(pre);
  return block;
}

// One list item with its marker. Returns it with the text still to append.
function snapshotInertListItem(doc, match, depth, options = {}) {
  const item = snapshotInertEl(doc, "p", "bob-snapshot-inert-li");
  item.setAttribute("data-depth", String(depth));
  item.setAttribute("style", `--bob-snapshot-inert-depth: ${depth}`);
  const task = /^\[(.)\](?:\s+|$)([\s\S]*)$/.exec(match[3]);
  const numbered = /^\d/.test(match[2]);
  if (!task || (options.keepText && numbered)) {
    const bullet = snapshotInertEl(doc, "span", "bob-snapshot-inert-bullet", numbered ? match[2] : "•");
    if (!options.keepText || !numbered) bullet.setAttribute("aria-hidden", "true");
    item.appendChild(bullet);
  }
  if (task) {
    const [glyph, label] = SNAPSHOT_INERT_TASKS[task[1]] || [`[${task[1]}]`, `task marked ${task[1]}`];
    const mark = snapshotInertEl(doc, "span", "bob-snapshot-inert-task", glyph);
    mark.setAttribute("aria-label", label);
    mark.setAttribute("data-task", task[1]);
    item.appendChild(mark);
    item.setAttribute("data-task", task[1]);
  }
  return { item, rest: task ? task[2] : match[3] };
}

// Lines of Markdown as inert blocks under `parent`. `level` counts the quotes
// and callouts around them.
function snapshotInertAppendBlocks(doc, parent, lines, options = {}, level = 0) {
  const nesting = options.join ? snapshotInertNesting() : null;
  const layered = (options.join || options.callouts) && level < SNAPSHOT_INERT_MAX_LEVEL;
  const quoteLine = layered ? /^ *>/ : /^\s{0,3}>/;
  // Text still collecting lines: a paragraph, or an item when lines are joined.
  let open = null;
  let listOpen = false;
  const flush = () => {
    if (open) snapshotInertAppendLines(doc, open.node, open.lines, options);
    open = null;
    listOpen = false;
  };
  const place = (node, indent) => {
    const depth = nesting ? nesting.blockAt(indent) : 0;
    if (depth) {
      node.classList.add("is-nested");
      node.setAttribute("style", `--bob-snapshot-inert-depth: ${depth}`);
    }
    return parent.appendChild(node);
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const indent = snapshotInertIndent(/^\s*/.exec(line)[0]);
    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    // Backticks later on the line make it inline code, not a fence.
    if (fence && !(options.keepText && fence[1][0] === "`" && fence[2].includes("`"))) {
      flush();
      const code = [];
      const close = new RegExp(`^\\s*${fence[1][0] === "`" ? "`" : "~"}{${fence[1].length},}\\s*$`);
      for (index += 1; index < lines.length && !close.test(lines[index]); index += 1) {
        code.push(nesting ? snapshotInertDedent(lines[index], indent) : lines[index]);
      }
      place(snapshotInertCodeBlock(doc, fence[2], code, options), indent);
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const heading = (options.keepText ? /^(#{1,6})\s+(.*?)(?:\s+#+)?\s*$/ : /^(#{1,6})\s+(.*?)\s*#*\s*$/).exec(line);
    if (heading) {
      flush();
      const node = snapshotInertEl(doc, `h${heading[1].length}`, "bob-snapshot-inert-heading");
      place(snapshotInertAppendInline(doc, node, snapshotInertLine(heading[2], options), options), indent);
      options.headings?.push({ level: heading[1].length, text: node.textContent, el: node });
      continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      flush();
      place(doc.createElement("hr"), indent);
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item && !(nesting && open && nesting.wraps(item, indent))) {
      flush();
      const depth = nesting ? nesting.itemAt(item, indent) : Math.min(8, Math.ceil(indent / 4));
      const { item: node, rest } = snapshotInertListItem(doc, item, depth, options);
      parent.appendChild(node);
      if (layered && /^>/.test(rest)) {
        // The item opens with a quote or callout: draw it beside the marker.
        node.classList.add("is-lead");
        lines[index] = " ".repeat(nesting ? nesting.textColumn() : 0) + rest;
        index -= 1;
      } else if (nesting) {
        const text = snapshotInertEl(doc, "span", "bob-snapshot-inert-li-text");
        node.appendChild(text);
        open = { node: text, lines: [rest] };
      } else {
        snapshotInertAppendInline(doc, node, snapshotInertLine(rest, options), options);
        listOpen = true;
      }
      continue;
    }
    if (quoteLine.test(line)) {
      flush();
      const quoted = [];
      for (; index < lines.length && quoteLine.test(lines[index]); index += 1) {
        quoted.push(lines[index].replace(/^\s*>\s?/, ""));
      }
      index -= 1;
      if (layered) {
        for (const node of snapshotInertQuotes(doc, quoted, options, level)) place(node, indent);
      } else {
        const quote = snapshotInertEl(doc, "blockquote", "bob-snapshot-inert-quote");
        quote.appendChild(snapshotInertAppendLines(doc, snapshotInertEl(doc, "p", "bob-snapshot-inert-p"), quoted, options));
        place(quote, indent);
      }
      continue;
    }
    const table = options.tables ? snapshotInertTableAt(lines, index) : null;
    if (table) {
      flush();
      place(snapshotInertTable(doc, table, options), indent);
      index = table.end - 1;
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      const rows = [];
      for (; index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index]); index += 1) rows.push(lines[index]);
      index -= 1;
      place(snapshotInertEl(doc, "pre", "bob-snapshot-inert-pre bob-snapshot-inert-table", rows.join("\n")), indent);
      continue;
    }
    if (nesting && !open) {
      const code = snapshotInertIndentedCodeAt(lines, index, nesting.codeIndent(indent));
      if (code) {
        place(snapshotInertCodeBlock(doc, "", code.lines, options), indent);
        index = code.end - 1;
        continue;
      }
    }
    // An indented line under a list item continues that item.
    const last = parent.children ? parent.children[parent.children.length - 1] : parent.lastChild;
    if (listOpen && /^\s+\S/.test(line) && last?.classList?.contains?.("bob-snapshot-inert-li")) {
      last.appendChild(doc.createElement("br"));
      snapshotInertAppendInline(doc, last, snapshotInertLine(line.trim(), options), options);
      continue;
    }
    listOpen = false;
    if (!open) open = { node: place(snapshotInertEl(doc, "p", "bob-snapshot-inert-p"), indent), lines: [] };
    open.lines.push(line);
  }
  flush();
  return parent;
}

// Kept Markdown as an inert page: properties, headings, paragraphs, lists,
// tasks, quotes, tables, and fenced code, all as text.
function snapshotInertRender(doc, markdown, options = {}) {
  const page = snapshotInertEl(doc, "div", `bob-snapshot-inert markdown-rendered ${options.className || ""}`.trim());
  page.setAttribute("data-inert", "page");
  const { frontmatter, body } = snapshotInertSplitFrontmatter(markdown);
  if (frontmatter.trim() && options.properties !== false) {
    const details = snapshotInertEl(doc, "details", "bob-snapshot-inert-properties");
    details.appendChild(snapshotInertEl(doc, "summary", "", "Properties"));
    details.appendChild(snapshotInertEl(doc, "pre", "bob-snapshot-inert-pre", frontmatter));
    page.appendChild(details);
  }
  return snapshotInertAppendBlocks(doc, page, body.split("\n"), options);
}
