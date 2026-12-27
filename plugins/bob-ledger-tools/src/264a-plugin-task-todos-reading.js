// --- Task TODO marks: Reading view -------------------------------------------
// Reading view gets the classes Live Preview uses. The detector's spans are
// source offsets, so each rendered text node of a row is first aligned with
// the row's source, and only aligned characters are wrapped. Nothing searches
// the rendered text for a marker: text that does not align stays plain, while
// the pill still shows the true count.

// Elements whose text is not the row's own words: nested rows and code
// blocks, controls, and chips other mark families add.
const TASK_TODO_READING_SKIP_TAGS = new Set([
  "UL", "OL", "PRE", "TABLE", "BLOCKQUOTE", "BUTTON", "INPUT", "SVG", "SCRIPT", "STYLE",
]);
const TASK_TODO_READING_SKIP_CLASS_RE =
  /(?:^|\s)(?:list-bullet|(?:list-)?collapse-indicator|bob-todo-pill|bob-answered-pill|bob-agent-(?:wait|next))(?:\s|$)/;
const TASK_TODO_READING_INLINE_TAGS = new Set([
  "A", "B", "CODE", "DEL", "EM", "I", "MARK", "S", "STRONG", "U",
]);
// Source text that renders as nothing, or as something other than itself.
const TASK_TODO_READING_SYNTAX_RE =
  /[\p{White_Space}*_~=`\\<>$[\]^]|<\/?[A-Za-z][^>]*>|\$[^$]+\$|\[\^[^\]]+\]|#[^\p{White_Space}#]+/gu;
const TASK_TODO_ENTITY_RE = /^&(?:#\d+|#[xX][\dA-Fa-f]+|[A-Za-z][A-Za-z\d]*);/;

// A row's source as it renders: its text after the checkbox, then its
// continuation lines without their indentation, joined with newlines.
// `starts` maps a line back: one-based line → where its text begins, in this
// string and in the raw line.
function taskTodoReadingSource(lines, lineIndex) {
  const first = lines[lineIndex];
  const item = taskReqListItem(first);
  if (!item) return null;
  const checkbox = taskReqParseCheckbox(item.body);
  const starts = new Map();
  let text = "";
  let work = "";
  let comment = null;
  const add = (line, index, offset) => {
    const masked = taskTodoMaskLine(line, comment, true);
    comment = masked.comment;
    if (text) {
      text += "\n";
      work += "\n";
    }
    starts.set(index + 1, { at: text.length, offset });
    text += line.slice(offset);
    work += masked.work.slice(offset);
  };
  add(first, lineIndex, checkbox ? first.length - checkbox.rest.length : item.bodyFrom);
  for (let index = lineIndex + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (taskReqListItem(line) || taskFenceMarker(line)) break;
    add(line, index, taskFenceIndent(line).offset);
  }
  const skip = new Uint8Array(text.length);
  for (let at = 0; at < work.length; at += 1) {
    if (work[at] < "\u0004" && work[at] !== TASK_TODO_INERT) skip[at] = 1;
  }
  for (const match of work.matchAll(TASK_TODO_READING_SYNTAX_RE)) {
    skip.fill(1, match.index, match.index + match[0].length);
  }
  return { text, work, starts, skip };
}

// Source offsets of each UTF-16 unit of `rendered`, read from `at`, or null
// when the texts differ. Whitespace collapses, a backslash escape loses its
// backslash, an entity is one character, and comments and fields vanish.
function taskTodoReadingMatch(source, at, rendered) {
  const { text, work } = source;
  const map = new Array(rendered.length);
  let from = at;
  let index = 0;
  while (index < rendered.length) {
    if (/\p{White_Space}/u.test(rendered[index])) {
      map[index] = from;
      index += 1;
      if (index === rendered.length || !/\p{White_Space}/u.test(rendered[index])) {
        while (from < text.length && /\p{White_Space}/u.test(text[from])) from += 1;
      }
      continue;
    }
    const entity = text[from] === "&" ? TASK_TODO_ENTITY_RE.exec(text.slice(from)) : null;
    if (entity && !rendered.startsWith(entity[0], index)) {
      const units = rendered.codePointAt(index) > 0xffff ? 2 : 1;
      map.fill(from, index, index + units);
      index += units;
      from += entity[0].length;
    } else if (text[from] === rendered[index]) {
      map[index] = from;
      index += 1;
      from += 1;
    } else if (text[from] === "\\" || work[from] === TASK_TODO_HIDDEN) {
      from += 1;
    } else {
      return null;
    }
  }
  return { map, end: from };
}

// Align text nodes with the source in order. Only syntax and excluded text
// may lie between two nodes; a node that does not fit is someone else's text
// and moves nothing.
function taskTodoReadingAlign(source, nodes) {
  const aligned = [];
  let cursor = 0;
  for (const node of nodes) {
    const value = String(node.nodeValue || "");
    if (!value.trim()) continue;
    for (let at = cursor; at <= source.text.length; at += 1) {
      const match = taskTodoReadingMatch(source, at, value);
      if (match) {
        aligned.push({ node, map: match.map });
        cursor = match.end;
        break;
      }
      if (!source.skip[at]) break;
    }
  }
  return aligned;
}

// The row's own text nodes, in document order.
function taskTodoReadingTextNodes(li) {
  const nodes = [];
  const visit = (parent) => {
    for (const node of Array.from(parent.childNodes || [])) {
      if (node.nodeType === 3) {
        nodes.push(node);
      } else if (
        node.nodeType === 1 &&
        !TASK_TODO_READING_SKIP_TAGS.has(String(node.tagName).toUpperCase()) &&
        !TASK_TODO_READING_SKIP_CLASS_RE.test(node.getAttribute("class") || "")
      ) {
        visit(node);
      }
    }
  };
  visit(li);
  return nodes;
}

// `node[from, to)` as its own text node.
function taskTodoReadingSplit(node, from, to) {
  if (to < node.nodeValue.length) node.splitText(to);
  return from > 0 ? node.splitText(from) : node;
}

// Wrap `ranges` (offsets into the row's source) in one aligned node. Tags
// and links keep their own look.
function taskTodoReadingWrap(entry, ranges, spans) {
  const { node, map } = entry;
  for (let up = node.parentNode; up && up.nodeType === 1; up = up.parentNode) {
    const tag = String(up.tagName).toUpperCase();
    if (tag === "A") return;
    if (tag === "LI") break;
  }
  for (const range of ranges.slice().reverse()) {
    let from = map.findIndex((at) => at >= range.from && at < range.to);
    if (from === -1) continue;
    let to = map.length;
    while (to > from && map[to - 1] >= range.to) to -= 1;
    const text = node.nodeValue;
    while (from < to && /\s/.test(text[from])) from += 1;
    while (to > from && /\s/.test(text[to - 1])) to -= 1;
    if (from === to) continue;
    const target = taskTodoReadingSplit(node, from, to);
    const span = node.ownerDocument.createElement("span");
    span.setAttribute("class", range.className);
    target.parentNode.insertBefore(span, target);
    span.appendChild(target);
    spans.push(span);
  }
}

// Insert the pill where the title ends: after the last title text, outside
// any inline element that ends there.
function taskTodoReadingPlacePill(li, aligned, titleEnd, pill) {
  let last = null;
  for (const entry of aligned) {
    if (entry.map[0] < titleEnd) last = entry;
  }
  if (!last) {
    const box = Array.from(li.childNodes).find((node) => String(node.tagName).toUpperCase() === "INPUT");
    li.insertBefore(pill, box ? box.nextSibling : li.firstChild);
    return;
  }
  let node = last.node;
  let cut = last.map.length;
  while (cut > 0 && last.map[cut - 1] >= titleEnd) cut -= 1;
  if (cut < node.nodeValue.length) node.splitText(cut);
  while (
    node.parentNode !== li &&
    TASK_TODO_READING_INLINE_TAGS.has(String(node.parentNode.tagName).toUpperCase())
  ) {
    node = node.parentNode;
  }
  node.parentNode.insertBefore(pill, node.nextSibling);
}

// Sweep a section now and whenever rows arrive: Tasks swaps its rows in
// later, and again on every checkbox click.
function taskTodoWatchReadingRows(el, ctx, sweep) {
  sweep();
  if (typeof MutationObserver !== "function" || typeof ctx.addChild !== "function") return;
  const row = (node) => node.nodeType === 1 && (node.tagName === "LI" || node.querySelector("li"));
  const observer = new MutationObserver((changes) => {
    if (changes.some((change) => Array.from(change.addedNodes).some(row))) sweep();
  });
  observer.observe(el, { childList: true, subtree: true });
  const child = new MarkdownRenderChild(el);
  child.register(() => observer.disconnect());
  ctx.addChild(child);
}

class BobLedgerToolsTaskTodosReadingMixin {
  setupTaskTodoReading() {
    this.taskTodoReadingRows = new WeakMap();
    if (typeof this.registerMarkdownPostProcessor === "function") {
      // After Tasks, before the families that turn metadata into chips.
      this.registerMarkdownPostProcessor((el, ctx) => this.renderTaskTodosIn(el, ctx), 44);
    }
  }

  // The pills have no style without the plugin. Wrapped text needs no undo.
  teardownTaskTodoReading() {
    for (const doc of this.markGateDocuments()) {
      for (const pill of Array.from(doc.querySelectorAll?.(`.${TASK_TODO_PILL_CLASS}`) || [])) {
        if (pill.closest?.(".cm-editor")) continue;
        pill.remove();
      }
    }
  }

  renderTaskTodosIn(el, ctx) {
    try {
      if (!el || !ctx || typeof ctx.getSectionInfo !== "function") return;
      // A folded recipe card shows one line, so its text proves nothing.
      const text = String(el.textContent || "");
      if (!text.includes(TASK_TODO_WORD) && !el.querySelector(".bob-sase-card")) return;
      taskTodoWatchReadingRows(el, ctx, () => this.sweepTaskTodoReading(el, ctx));
    } catch (error) {
      // A mark never breaks Reading view.
    }
  }

  // Paint every row of a section. Rows that already show their markers are
  // left alone, so repeated sweeps settle.
  sweepTaskTodoReading(el, ctx) {
    if (!this.taskTodoMarksActive) return;
    let info = null;
    try {
      info = ctx.getSectionInfo(el);
    } catch (error) {
      info = null;
    }
    const records = info && taskTodosForText(info.text);
    if (!records) return;
    const byLine = new Map();
    const entryAt = (line) => {
      if (!byLine.has(line)) byLine.set(line, { task: null, items: [] });
      return byLine.get(line);
    };
    for (const record of records) {
      if (!record.items.length && !record.faded.length) continue;
      entryAt(record.line).task = record;
      for (const item of [...record.items, ...record.faded]) {
        if (item.kind !== "sase-block") entryAt(item.line).items.push({ item, faded: record.closed });
      }
    }
    if (!byLine.size) return;
    const lines = info.text.split(/\r?\n/);
    for (const li of this.taskAnatomyRenderedRows(el)) {
      if (String(li.tagName).toUpperCase() !== "LI") continue;
      try {
        const mapped = this.taskAnatomyReadingSectionLine(li, info, lines);
        if (mapped) this.paintTaskTodoReadingRow(li, lines, mapped.lineIndex, byLine);
      } catch (error) {
        continue;
      }
    }
  }

  paintTaskTodoReadingRow(li, lines, lineIndex, byLine) {
    const known = this.taskTodoReadingRows.get(li);
    if (known && known.source === lines[lineIndex]) return;
    const source = taskTodoReadingSource(lines, lineIndex);
    if (!source) return;
    const ranges = [];
    for (const [line, { at, offset }] of source.starts) {
      const entry = byLine.get(line);
      if (!entry) continue;
      for (const { item, faded } of entry.items) {
        for (const range of taskTodoLineRanges([item], faded)) {
          ranges.push({ ...range, from: at + range.from - offset, to: at + range.to - offset });
        }
      }
    }
    const own = byLine.get(lineIndex + 1);
    const task = own ? own.task : null;
    const model = taskTodoPillModel(task);
    if (!ranges.length && !model) return;
    const row = { source: lines[lineIndex], task: Boolean(task), spans: [] };
    const nodes = taskTodoReadingTextNodes(li);
    if (model) {
      const pill = buildTaskTodoPill(li.ownerDocument, model, () => this.jumpToTaskTodoInReading(li));
      const { at, offset } = source.starts.get(lineIndex + 1);
      const titleEnd = at + taskTodoTitleEnd(lines[lineIndex]) - offset;
      taskTodoReadingPlacePill(li, taskTodoReadingAlign(source, nodes), titleEnd, pill);
    }
    // The pill may have split a node, so align again.
    for (const entry of taskTodoReadingAlign(source, model ? taskTodoReadingTextNodes(li) : nodes)) {
      taskTodoReadingWrap(entry, ranges, row.spans);
    }
    this.taskTodoReadingRows.set(li, row);
  }

  // Open whatever hides the task's first rendered marker, then show it. A
  // nested task's markers are its own.
  jumpToTaskTodoInReading(li) {
    try {
      const rowOf = (node) => node.parentNode && node.parentNode.closest("li");
      const mark = Array.from(li.querySelectorAll(`.${TASK_TODO_MARK_CLASS}`)).find((candidate) => {
        let row = rowOf(candidate);
        while (row && row !== li && !this.taskTodoReadingRows.get(row)?.task) row = rowOf(row);
        return row === li;
      });
      for (let row = mark && rowOf(mark); row; row = row === li ? null : rowOf(row)) {
        if (!row.classList.contains("is-collapsed")) continue;
        const toggle = Array.from(row.children).find((child) =>
          /collapse-indicator/.test(child.getAttribute("class") || ""),
        );
        if (toggle) toggle.click();
        else row.classList.remove("is-collapsed");
      }
      const target = mark || li.querySelector(".bob-sase-card") || li;
      target.scrollIntoView({ block: "center" });
      return true;
    } catch (error) {
      return false;
    }
  }
}
