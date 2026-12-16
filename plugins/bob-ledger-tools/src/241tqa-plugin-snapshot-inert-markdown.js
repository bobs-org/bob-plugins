// Inert Markdown for kept bytes. A kept version is a record, not a live note,
// so the version sheet never hands it to Obsidian's renderer: this builds the
// page from text nodes alone. No Dataview query runs (a query shows as its
// code), a task is a glyph with no checkbox to toggle, an embed is a labelled
// placeholder rather than the live note, and a link shows its text exactly as
// written: nothing resolves, navigates, or rewrites it.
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

function snapshotInertAppendInline(doc, parent, text) {
  const source = String(text ?? "");
  // A fresh scanner per call: emphasis recurses into its own text.
  const pattern = new RegExp(SNAPSHOT_INERT_INLINE.source, "g");
  let at = 0;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    if (match.index > at) parent.appendChild(doc.createTextNode(source.slice(at, match.index)));
    at = match.index + match[0].length;
    if (match[2] !== undefined) {
      parent.appendChild(snapshotInertEl(doc, "code", "bob-snapshot-inert-code", match[2]));
    } else if (match[3] !== undefined || match[4] !== undefined) {
      const name = match[3] !== undefined ? snapshotInertLinkText(match[3]) : (match[4] || match[5] || "image");
      const embed = snapshotInertEl(doc, "span", "bob-snapshot-inert-embed", `⧉ ${name}`);
      embed.setAttribute("title", `Embedded ${match[0]} — not shown live in a kept version`);
      embed.setAttribute("data-inert", "embed");
      parent.appendChild(embed);
    } else if (match[6] !== undefined || match[7] !== undefined) {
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
      snapshotInertAppendInline(doc, node, inner);
      parent.appendChild(node);
    }
  }
  if (at < source.length) parent.appendChild(doc.createTextNode(source.slice(at)));
  return parent;
}

// Obsidian hides a trailing block id in reading view; so does this page.
function snapshotInertLine(line) {
  return String(line).replace(/\s+\^[A-Za-z0-9-]+\s*$/, "");
}

function snapshotInertAppendLines(doc, parent, lines) {
  lines.forEach((line, index) => {
    if (index) parent.appendChild(doc.createElement("br"));
    snapshotInertAppendInline(doc, parent, snapshotInertLine(line));
  });
  return parent;
}

function snapshotInertIndent(text) {
  let width = 0;
  for (const char of String(text)) width += char === "\t" ? 4 : 1;
  return width;
}

function snapshotInertCodeBlock(doc, info, lines) {
  const language = String(info || "").trim().split(/\s+/)[0].toLowerCase();
  const block = snapshotInertEl(doc, "div", "bob-snapshot-inert-fence");
  if (SNAPSHOT_INERT_QUERY_LANGUAGES.includes(language)) {
    block.classList?.add?.("is-query");
    block.appendChild(snapshotInertEl(doc, "p", "bob-snapshot-inert-caption", `${language} query · not run in a kept version`));
  }
  const pre = snapshotInertEl(doc, "pre", "bob-snapshot-inert-pre");
  const code = snapshotInertEl(doc, "code", "", lines.join("\n"));
  if (language) code.setAttribute("data-language", language);
  pre.appendChild(code);
  block.appendChild(pre);
  return block;
}

function snapshotInertListItem(doc, match) {
  const depth = Math.min(8, Math.ceil(snapshotInertIndent(match[1]) / 4));
  const item = snapshotInertEl(doc, "p", "bob-snapshot-inert-li");
  item.setAttribute("data-depth", String(depth));
  item.setAttribute("style", `--bob-snapshot-inert-depth: ${depth}`);
  let rest = match[3];
  const task = /^\[(.)\](?:\s+|$)([\s\S]*)$/.exec(rest);
  if (task) {
    const [glyph, label] = SNAPSHOT_INERT_TASKS[task[1]] || [`[${task[1]}]`, `task marked ${task[1]}`];
    const mark = snapshotInertEl(doc, "span", "bob-snapshot-inert-task", glyph);
    mark.setAttribute("aria-label", label);
    mark.setAttribute("data-task", task[1]);
    item.appendChild(mark);
    item.setAttribute("data-task", task[1]);
    rest = task[2];
  } else {
    const marker = /^\d/.test(match[2]) ? match[2] : "•";
    const bullet = snapshotInertEl(doc, "span", "bob-snapshot-inert-bullet", marker);
    bullet.setAttribute("aria-hidden", "true");
    item.appendChild(bullet);
  }
  snapshotInertAppendInline(doc, item, snapshotInertLine(rest));
  return item;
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
  const lines = body.split("\n");
  let paragraph = [];
  let listOpen = false;
  const flush = () => {
    if (paragraph.length) page.appendChild(snapshotInertAppendLines(doc, snapshotInertEl(doc, "p", "bob-snapshot-inert-p"), paragraph));
    paragraph = [];
  };
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fence = /^\s*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      flush();
      listOpen = false;
      const code = [];
      const close = new RegExp(`^\\s*${fence[1][0] === "`" ? "`" : "~"}{${fence[1].length},}\\s*$`);
      for (index += 1; index < lines.length && !close.test(lines[index]); index += 1) code.push(lines[index]);
      page.appendChild(snapshotInertCodeBlock(doc, fence[2], code));
      continue;
    }
    if (!line.trim()) {
      flush();
      listOpen = false;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      listOpen = false;
      const node = snapshotInertEl(doc, `h${heading[1].length}`, "bob-snapshot-inert-heading");
      page.appendChild(snapshotInertAppendInline(doc, node, snapshotInertLine(heading[2])));
      continue;
    }
    if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
      flush();
      listOpen = false;
      page.appendChild(doc.createElement("hr"));
      continue;
    }
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flush();
      listOpen = true;
      page.appendChild(snapshotInertListItem(doc, item));
      continue;
    }
    if (/^\s{0,3}>/.test(line)) {
      flush();
      listOpen = false;
      const quoted = [];
      for (; index < lines.length && /^\s{0,3}>/.test(lines[index]); index += 1) {
        quoted.push(lines[index].replace(/^\s{0,3}>\s?/, ""));
      }
      index -= 1;
      const quote = snapshotInertEl(doc, "blockquote", "bob-snapshot-inert-quote");
      quote.appendChild(snapshotInertAppendLines(doc, snapshotInertEl(doc, "p", "bob-snapshot-inert-p"), quoted));
      page.appendChild(quote);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      listOpen = false;
      const rows = [];
      for (; index < lines.length && /^\s*\|.*\|\s*$/.test(lines[index]); index += 1) rows.push(lines[index]);
      index -= 1;
      page.appendChild(snapshotInertEl(doc, "pre", "bob-snapshot-inert-pre bob-snapshot-inert-table", rows.join("\n")));
      continue;
    }
    // An indented line under a list item continues that item.
    const last = page.children ? page.children[page.children.length - 1] : page.lastChild;
    if (listOpen && /^\s+\S/.test(line) && last?.classList?.contains?.("bob-snapshot-inert-li")) {
      last.appendChild(doc.createElement("br"));
      snapshotInertAppendInline(doc, last, snapshotInertLine(line.trim()));
      continue;
    }
    listOpen = false;
    paragraph.push(line);
  }
  flush();
  return page;
}
