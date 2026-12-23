// The inert page's options for a long document, such as the plan an agent
// wants reviewed. `snapshotInertDocument` turns them all on. The note version
// sheet uses none of them.
//
// Every option keeps the page inert: text nodes only, nothing runs, loads,
// resolves, or navigates.
const SNAPSHOT_INERT_DOCUMENT = Object.freeze({
  // Hard-wrapped lines flow into one paragraph or list item, and a block
  // inside a list item is indented with it.
  join: true,
  tables: true,
  callouts: true,
  // Nothing the author can see in Obsidian goes missing: a trailing `^word`
  // stays, a line that starts with inline triple backticks is not a fence,
  // and `2 ** 3`, `x == y`, and `*.py` are not emphasis.
  keepText: true,
  // Captions do not mention kept versions, and link targets are page text.
  // Beyond a decision's id and branch, no document text enters an attribute.
  neutral: true,
});
const SNAPSHOT_INERT_MAX_LEVEL = 8;

// SNAPSHOT_INERT_INLINE with the same groups, plus 15, an escaped character.
// Marks must hug their text and stand clear of words. Code inside them may
// contain the mark itself. No pattern reads past the next mark of its kind, so
// a long page of unclosed marks still draws quickly.
const SNAPSHOT_INERT_INLINE_STRICT = (() => {
  const marked = (mark, char, not = "") =>
    `(?<![\\w${char}])${mark}(?![\\s${char}]${not})((?:\`[^\`\\n]*\`|\\\\.|[^${char}\\n\`\\\\])+?)(?<!\\s)${mark}(?![\\w${char}])`;
  // A link target may hold one level of parentheses.
  const target = (count) => `\\(((?:[^()\\n]|\\([^()\\n]*\\))${count})\\)`;
  return new RegExp([
    "(?<!(?<!\\\\)`)(`+)(?!`)([\\s\\S]*?[^`])\\1(?!`)", // 1-2 inline code
    "!\\[\\[([^[\\]\\n]+)\\]\\]", // 3 wiki embed
    `!\\[([^[\\]\\n]*)\\]${target("*")}`, // 4-5 Markdown embed
    "\\[\\[([^[\\]\\n]+)\\]\\]", // 6 wikilink
    `\\[([^[\\]\\n]+)\\]${target("+")}`, // 7-8 Markdown link
    marked("\\*\\*", "*"), // 9 bold
    marked("__", "_", "|\\w+__"), // 10 bold, but `__init__` is a name
    marked("~~", "~"), // 11 strike
    marked("==", "=", "|\\W"), // 12 highlight, but `==|` is code
    marked("\\*", "*"), // 13 italic
    marked("_", "_"), // 14 italic
    "\\\\([!-/:-@\\[-`{-~])", // 15 escaped character
  ].join("|"), "g");
})();

// One space inside each end of a code span only separates its backticks.
function snapshotInertCodeText(text) {
  return /^ .*[^ ].* $/s.test(text) ? text.slice(1, -1) : text;
}

// A link or embed with its target beside it, when its text does not say it.
function snapshotInertAppendTargeted(doc, parent, match, options) {
  const wiki = match[3] ?? match[6];
  const isEmbed = match[3] !== undefined || match[4] !== undefined;
  const target = (wiki !== undefined ? wiki.split("|")[0] : match[5] ?? match[8]).trim();
  const shown = wiki !== undefined ? snapshotInertLinkText(wiki) : (match[4] ?? match[7]) || target || "image";
  const node = snapshotInertEl(doc, "span", isEmbed ? "bob-snapshot-inert-embed" : "bob-snapshot-inert-link", isEmbed ? "⧉ " : "");
  node.setAttribute("data-inert", isEmbed ? "embed" : "link");
  if (isEmbed) node.setAttribute("title", "Shown as text, not loaded");
  if (match[7] !== undefined) snapshotInertAppendInline(doc, node, shown, options);
  else node.appendChild(doc.createTextNode(shown));
  parent.appendChild(node);
  if (target && target !== shown) parent.appendChild(snapshotInertEl(doc, "span", "bob-snapshot-inert-target", ` (${target})`));
}

// Hard-wrapped lines as flowing text. Two trailing spaces still break a line,
// and each link definition keeps its own.
function snapshotInertAppendJoined(doc, parent, lines, options) {
  let text = "";
  lines.forEach((raw, index) => {
    const line = snapshotInertLine(raw, options).trim();
    if (index && (/ {2}$/.test(lines[index - 1]) || /^\[[^\]]+\]:\s/.test(line))) {
      snapshotInertAppendInline(doc, parent, text, options);
      parent.appendChild(doc.createElement("br"));
      text = line;
    } else {
      text += `${text ? " " : ""}${line}`;
    }
  });
  return snapshotInertAppendInline(doc, parent, text, options);
}

// Where blocks sit inside list items: the column each open item's text starts
// at. A line belongs to the deepest item whose text it reaches.
function snapshotInertNesting() {
  const columns = [];
  const settle = (indent) => {
    while (columns.length && indent < columns[columns.length - 1]) columns.pop();
    return Math.min(SNAPSHOT_INERT_MAX_LEVEL, columns.length);
  };
  return {
    blockAt: settle,
    textColumn: () => columns[columns.length - 1] ?? 0,
    itemAt(item, indent) {
      const depth = settle(indent);
      const gap = /^\s*/.exec(item[0].slice(item[1].length + item[2].length))[0].length;
      columns.push(indent + item[2].length + (gap > 4 ? 1 : gap));
      return depth;
    },
    // Wrapped text that happens to start with a number, such as "in\n2026. We".
    wraps: (item, indent) => /^\d/.test(item[2]) && Number.parseInt(item[2], 10) !== 1 &&
      indent >= (columns[columns.length - 1] ?? 0),
    codeIndent: (indent) => {
      settle(indent);
      return (columns[columns.length - 1] ?? 0) + 4;
    },
  };
}

function snapshotInertDedent(line, width) {
  let at = 0;
  for (let column = 0; column < width && /[ \t]/.test(line[at] || ""); at += 1) column += line[at] === "\t" ? 4 : 1;
  return line.slice(at);
}

// Code marked only by its indent, as `{ lines, end }`, or null.
function snapshotInertIndentedCodeAt(lines, start, width) {
  const reaches = (line) => snapshotInertIndent(/^\s*/.exec(line)[0]) >= width;
  if (!reaches(lines[start])) return null;
  let end = start + 1;
  for (let index = end; index < lines.length && (!lines[index].trim() || reaches(lines[index])); index += 1) {
    if (lines[index].trim()) end = index + 1;
  }
  return { lines: lines.slice(start, end).map((line) => snapshotInertDedent(line, width)), end };
}

// ---- Tables ----

// One row's cells. `\|` is a pipe in a cell, and so is any pipe in a code span
// when `spans` is set.
function snapshotInertCells(line, spans) {
  const source = line.trim().replace(/^\|/, "");
  const pattern = spans ? /\\\||\||(?<!`)(`+)(?!`)(?:.*?[^`])\1(?!`)/g : /\\\||\|/g;
  const cells = [];
  let cell = "";
  let at = 0;
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    cell += source.slice(at, match.index);
    at = match.index + match[0].length;
    if (match[0] === "|") {
      cells.push(cell.trim());
      cell = "";
    } else {
      cell += match[0].replace(/\\\|/g, "|");
    }
  }
  cell += source.slice(at);
  // The row's closing pipe does not open another cell.
  if (cell.trim() || !cells.length) cells.push(cell.trim());
  return cells;
}

// The table that starts at `lines[start]` as `{ align, head, rows, end }`, or
// null. The header sets the column count: a formatter that split a code span at
// its pipe gives the rule and the rows too many. A row keeps any cells beyond
// its header's, because they are text too.
function snapshotInertTableAt(lines, start) {
  const rule = lines[start + 1];
  if (!lines[start].includes("|") || !rule?.includes("|") || !/^[\s|:-]+$/.test(rule)) return null;
  const marks = snapshotInertCells(rule, false);
  if (!marks.every((mark) => /^:?-+:?$/.test(mark))) return null;
  // A stray backtick can hide a real cell edge. Then the plain split fits.
  const split = (line, columns) => {
    const cells = snapshotInertCells(line, true);
    if (cells.length === columns) return cells;
    const plain = snapshotInertCells(line, false);
    return plain.length === columns ? plain : cells;
  };
  const head = split(lines[start], marks.length);
  const piped = (line) => /^\s*\|.*\|\s*$/.test(line);
  if (head.length !== marks.length && !(piped(lines[start]) && piped(rule))) return null;
  const rows = [];
  let end = start + 2;
  for (; end < lines.length && lines[end].trim() && !/^\s*(?:>|#{1,6}\s|[-*+]\s|\d+[.)]\s|`{3}|~{3})/.test(lines[end]); end += 1) {
    const cells = split(lines[end], head.length);
    while (cells.length < head.length) cells.push("");
    rows.push(cells);
  }
  const align = marks.slice(0, head.length).map((mark) => (mark.endsWith(":") ? (mark.startsWith(":") ? "is-center" : "is-right") : ""));
  return { align, head, rows, end };
}

// A table in its own scrolling box, which the keyboard can reach.
function snapshotInertTable(doc, { align, head, rows }, options) {
  const box = snapshotInertEl(doc, "div", "bob-snapshot-inert-table-box");
  box.setAttribute("tabindex", "0");
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Table");
  const table = box.appendChild(doc.createElement("table"));
  const addRow = (section, tag, cells) => {
    const row = section.appendChild(doc.createElement("tr"));
    cells.forEach((text, column) => {
      const cell = snapshotInertEl(doc, tag, align[column] || "");
      if (tag === "th") cell.setAttribute("scope", "col");
      row.appendChild(snapshotInertAppendInline(doc, cell, text, options));
    });
  };
  addRow(table.appendChild(doc.createElement("thead")), "th", head);
  const body = table.appendChild(doc.createElement("tbody"));
  for (const cells of rows) addRow(body, "td", cells);
  return box;
}

// ---- Quotes and callouts ----

// SASE's branch header, read the way its own parser does
// (`sase_core::plan::decisions::callout`): the id is the first word, a branch
// needs `=` right after it, no `=` means "yes", and the rest is prose.
function snapshotInertDecisionHeader(line) {
  const header = /^\s*\[!decision\]\s*([^\s=]*)(.*)$/.exec(line);
  if (!header) return null;
  const branch = /^\s*=\s*(\S*)(.*)$/.exec(header[2]);
  return { id: header[1], branch: branch ? branch[1] : "yes", prose: (branch ? branch[2] : header[2]).trim() };
}

// One run of quoted lines as nodes. A callout starts on the first line; a
// decision header also starts one mid-quote, ending whatever came before it.
function snapshotInertQuotes(doc, quoted, options, level) {
  const groups = [];
  quoted.forEach((line, index) => {
    const decision = options.callouts ? snapshotInertDecisionHeader(line) : null;
    const callout = options.callouts && !index ? /^\s*\[!([^\]]+)\][+-]?(.*)$/.exec(line) : null;
    if (decision) groups.push({ decision, lines: [decision.prose] });
    else if (callout) groups.push({ callout, lines: [] });
    else if (!index) groups.push({ lines: [line] });
    else groups[groups.length - 1].lines.push(line);
  });
  const nested = { ...options, headings: null };
  return groups.map(({ decision, callout, lines }) => {
    if (!decision && !callout) {
      const quote = snapshotInertEl(doc, "blockquote", "bob-snapshot-inert-quote");
      if (options.join) return snapshotInertAppendBlocks(doc, quote, lines, nested, level + 1);
      quote.appendChild(snapshotInertAppendLines(doc, snapshotInertEl(doc, "p", "bob-snapshot-inert-p"), lines, options));
      return quote;
    }
    const box = snapshotInertEl(doc, "div", "bob-snapshot-inert-callout");
    const title = box.appendChild(snapshotInertEl(doc, "p", "bob-snapshot-inert-callout-title"));
    if (decision) {
      const { id, branch } = decision;
      box.classList.add("is-decision");
      if (id && branch) {
        box.setAttribute("data-decision", id);
        box.setAttribute("data-branch", branch);
      }
      title.appendChild(snapshotInertEl(doc, "span", "bob-snapshot-inert-callout-branch", id ? `${id} = ${branch}` : "decision"));
      title.appendChild(snapshotInertEl(doc, "span", "bob-snapshot-inert-callout-state"));
    } else {
      const type = callout[1].trim();
      title.appendChild(snapshotInertEl(doc, "span", "bob-snapshot-inert-callout-type", type.charAt(0).toUpperCase() + type.slice(1)));
      const words = callout[2].trim();
      if (words) snapshotInertAppendInline(doc, title.appendChild(snapshotInertEl(doc, "span", "")), words, options);
    }
    return snapshotInertAppendBlocks(doc, box, lines, nested, level + 1);
  });
}

// ---- The document page ----

// A document as `{ page, headings }`. `headings` holds `{ level, text, el }` in
// page order for an outline; a heading inside a quote is not one of them.
function snapshotInertDocument(doc, markdown, options = {}) {
  const headings = [];
  const page = snapshotInertRender(doc, markdown, {
    ...options,
    ...SNAPSHOT_INERT_DOCUMENT,
    className: `bob-snapshot-inert-document ${options.className || ""}`.trim(),
    headings,
  });
  return { page, headings };
}

// Marks each decision passage on a drawn page as selected or not. `values` maps
// a decision id to its value: true, false, or a choice key. A passage whose
// decision has no value stays unmarked. Only the marks change, so the reader
// keeps its scroll position and focus.
function snapshotInertMarkDecisions(page, values) {
  for (const box of page.querySelectorAll("[data-decision]")) {
    const id = box.getAttribute("data-decision");
    const value = values && Object.prototype.hasOwnProperty.call(values, id) ? values[id] : null;
    const branch = value === true ? "yes" : value === false ? "no" : value;
    const mark = branch === null || branch === undefined ? "" : box.getAttribute("data-branch") === branch ? "is-selected" : "is-unselected";
    box.classList.remove("is-selected", "is-unselected");
    if (mark) box.classList.add(mark);
    const state = box.querySelector(".bob-snapshot-inert-callout-state");
    state.textContent = mark === "is-selected" ? "selected" : mark ? "not selected" : "";
  }
}
