// Rows past this stay out of the DOM. The arrow keys still reach them all.
const SASE_MENU_ROWS = 100;
const SASE_DOC_LINES = 6;
// LSP completion kinds worth a word. Plain text (1) says nothing about a row.
const SASE_KINDS = {
  2: "method", 3: "function", 4: "constructor", 5: "field", 6: "variable", 7: "class", 8: "interface",
  9: "module", 10: "property", 11: "unit", 12: "value", 13: "enum", 14: "keyword", 15: "snippet", 16: "color",
  17: "file", 18: "reference", 19: "folder", 20: "enum member", 21: "constant", 22: "struct", 23: "event",
  24: "operator", 25: "type",
};

function saseKind({ kind, labelDetails }) {
  return labelDetails?.description || SASE_KINDS[kind] || "";
}

// The first mounted row. Hold the window still until the selection gets near
// an edge, so most arrow keys repaint two rows.
function saseWindow(total, index, start = 0) {
  if (index < start + 8 || index >= start + SASE_MENU_ROWS - 8) start = index - SASE_MENU_ROWS / 2;
  return Math.max(0, Math.min(start, total - SASE_MENU_ROWS));
}

// Split a label where its recipe ink or the typed letters begin and end.
function saseLabelParts(label, query = "") {
  let from = /^[#%+@!/]/.test(label) ? 1 : 0;
  let to = from + query.length;
  if (!query || label.slice(from, to).toLowerCase() !== query) from = to = 0;
  const tokens = saseLexicalTokens([label]);
  const cuts = [0, from, to, label.length, ...tokens.flatMap(token => [token.from, token.to])].sort((a, b) => a - b);
  const parts = [];
  for (let i = 1; i < cuts.length; i++) {
    const [start, end] = [cuts[i - 1], cuts[i]];
    if (start === end) continue;
    const token = tokens.find(token => token.from <= start && end <= token.to);
    const cls = [token && "bob-sase-token bob-sase-" + token.style, from <= start && end <= to && "bob-sase-typed"];
    parts.push({ text: label.slice(start, end), cls: cls.filter(Boolean).join(" ") });
  }
  return parts;
}

// A plain string is plain text in a completion, unlike in a hover reply.
function saseDocs(row) {
  const docs = row.docs ?? row.item.documentation;
  return typeof docs === "string" ? docs && { kind: "plaintext", value: docs } : docs?.value ? docs : null;
}

// How many lines to set aside, from the longest documentation in the reply.
// The pane keeps that height for every row, so moving can't resize the menu.
function saseDocLines(rows) {
  let lines = 0;
  for (const row of rows) {
    const docs = saseDocs(row);
    if (!docs && saseDeferred(row.item)) return SASE_DOC_LINES;
    let own = 0;
    for (const line of docs?.value.split("\n", 4 * SASE_DOC_LINES) ?? []) if (line.trim()) own += Math.ceil(line.length / 70);
    lines = Math.max(lines, own);
    if (lines >= SASE_DOC_LINES) return SASE_DOC_LINES;
  }
  return lines;
}

// Start under the token's first character. A token can wrap, so clear every
// row from there to the caret, whichever side the menu ends up on.
function saseAnchor({ view, popup }) {
  return pos => {
    const start = view.coordsAtPos(pos);
    const caret = view.state.field(popup)?.fixes ? null : view.coordsAtPos(view.state.selection.main.head, -1);
    return start && caret ? {
      left: start.left, right: start.right,
      top: Math.min(start.top, caret.top), bottom: Math.max(start.bottom, caret.bottom),
    } : start;
  };
}

// One menu stays mounted from the first visible row until the list closes.
// CM6 keeps this DOM while the tooltip's `create` stays the same function.
function saseMenu(controller) {
  const { id, view, popup, plugin } = controller;
  const { app } = plugin;
  const dom = view.dom.ownerDocument.createElement("div");
  dom.className = "bob-sase-completion";
  // Focus stays in the editor wherever the press lands.
  dom.addEventListener("mousedown", event => event.preventDefault());
  const box = dom.createDiv({ cls: "bob-sase-options" });
  box.id = id;
  box.setAttribute("role", "listbox");
  const docs = dom.createDiv({ cls: "bob-sase-docs" });
  const foot = dom.createDiv({ cls: "bob-sase-foot" });
  foot.setAttribute("aria-hidden", "true");
  const ctrl = Platform?.isMacOS ? "⌃" : "Ctrl+";
  for (const [keys, does] of [[["Tab"], "accept"], [[ctrl + "N", ctrl + "P"], "move"], [["Esc"], "close"]]) {
    const hint = foot.createEl("span");
    for (const key of keys) hint.createEl("kbd", { text: key });
    hint.createEl("span", { text: does });
  }
  const count = foot.createEl("span", { cls: "bob-sase-count" });

  const anchor = saseAnchor(controller);
  const options = [];
  const resolving = {};
  let painted, active, start, described, component, timer, room;
  let lines = 0;

  const option = () => {
    const el = box.createDiv({ cls: "bob-sase-option" });
    const [label, detail, kind] = ["label", "detail", "kind"].map(name => el.createEl("span", { cls: "bob-sase-" + name }));
    const entry = { el, label, detail, kind, row: null, query: null };
    el.setAttribute("role", "option");
    el.addEventListener("mousedown", event => {
      if (event.button === 0) controller.accept(entry.row);
    });
    return entry;
  };
  const fill = (rows, queries) => {
    rows.slice(start, start + SASE_MENU_ROWS).forEach((row, i) => {
      const entry = options[i] ??= option();
      const { el, label } = entry;
      el.id = id + "-" + (start + i);
      el.setAttribute("aria-posinset", String(start + i + 1));
      el.setAttribute("aria-setsize", String(rows.length));
      const query = queries?.[row.span] ?? "";
      if (entry.row === row && entry.query === query) return;
      label.replaceChildren();
      for (const part of saseLabelParts(row.label, query)) label.createEl("span", part);
      if (entry.row !== row) {
        entry.detail.textContent = row.item.detail || row.item.labelDetails?.detail || "";
        entry.kind.textContent = saseKind(row.item);
      }
      Object.assign(entry, { row, query });
    });
    for (const { el } of options.splice(Math.min(rows.length, SASE_MENU_ROWS))) el.remove();
  };
  // Scroll only the list. scrollIntoView could move the note as well.
  const reveal = () => {
    if (!active) return;
    const { offsetTop: top, offsetHeight: tall } = active.el;
    if (top < box.scrollTop) box.scrollTop = top;
    else if (top + tall > box.scrollTop + box.clientHeight) box.scrollTop = top + tall - box.clientHeight;
  };

  // A late render lands in a body that already left the pane.
  const render = (row, path) => {
    component?.unload();
    component = null;
    docs.replaceChildren();
    const value = saseDocs(row);
    if (value) component = saseMarkdown(plugin, path, value, docs.createDiv());
  };
  const describe = ({ selected: row, reply: { client }, path, fixes }) => {
    if (row === described) return;
    const last = described;
    described = row;
    clearTimeout(timer);
    // A fresh reply repeats the same row. Leave its text alone.
    if (last && saseSameRow(last, row)) {
      row.docs ??= last.docs;
      if (saseDocs(last)?.value === saseDocs(row)?.value) return;
    }
    render(row, path);
    if (fixes || saseDocs(row) || !saseDeferred(row.item) || !client.resolveCompletion) return;
    // Wait out a held arrow key. This reply only ever fills the pane.
    timer = setTimeout(async () => {
      const details = await client.request("completionItem/resolve", row.item, { key: resolving, timeout: 3000 }).catch(() => null);
      if (!details?.documentation) return;
      row.docs = details.documentation;
      if (described && saseSameRow(described, row)) {
        described.docs = row.docs;
        render(described, path);
      }
    }, 60);
  };

  const paint = list => {
    const { rows, all, queries, selected } = list;
    const index = rows.indexOf(selected);
    const first = saseWindow(rows.length, index, start);
    const moved = rows === painted?.rows && first !== start ? start - first : 0;
    if (rows !== painted?.rows || queries !== painted.queries || moved) {
      start = first;
      fill(rows, queries);
      // The same rows sit at new offsets. Keep them where they are on screen.
      if (moved) box.scrollTop += moved * options[0].el.offsetHeight;
    }
    if (all !== painted?.all) {
      if (!list.fixes) lines = Math.max(lines, saseDocLines(all));
      docs.hidden = !lines;
      docs.setAttribute("style", "--bob-sase-doc-lines: " + lines);
    }
    active?.el.removeAttribute("aria-selected");
    active = options[index - start];
    active?.el.setAttribute("aria-selected", "true");
    count.textContent = index + 1 + " / " + rows.length;
    box.setAttribute("aria-label", list.fixes ? "SASE quick fixes" : "SASE completions");
    describe(list);
    painted = list;
  };
  paint(view.state.field(popup));

  // Obsidian handles New note and Command palette before editor keydown.
  // Shadow only those shortcuts, and only for this tooltip's lifetime.
  const scope = new Scope(app.scope);
  for (const key of ["n", "p"]) {
    scope.register(["Ctrl"], key, event =>
      !view.contentDOM.contains(event.target) || !controller.key(event));
  }
  return {
    dom,
    // CM6 never forgets a height it shrank a tooltip to, which would leave a
    // gap once the list narrows. Cap the height at the roomier side instead.
    resize: false,
    getCoords(pos) {
      const rect = anchor(pos);
      const next = rect && Math.floor(Math.max(rect.top, dom.ownerDocument.documentElement.clientHeight - rect.bottom)) + "px";
      if (next && next !== dom.style.maxHeight) dom.style.maxHeight = next;
      return rect;
    },
    mount() {
      app.keymap.pushScope(scope);
      reveal();
    },
    update({ state }) {
      const list = state.field(popup);
      if (!list?.open || list === painted) return;
      paint(list);
      reveal();
    },
    positioned() {
      if (dom.style.maxHeight === room) return;
      room = dom.style.maxHeight;
      reveal();
    },
    destroy() {
      clearTimeout(timer);
      painted.reply.client.rpc?.cancel(resolving);
      described = null;
      component?.unload();
      app.keymap.popScope(scope);
    },
  };
}

// Bob Snippets leaves Tab alone while it can see .bob-sase-completion. This
// message owns no keys, so it must not use that class.
function saseStartupNotice(controller) {
  const dom = controller.view.dom.ownerDocument.createElement("div");
  dom.className = "bob-sase-startup";
  dom.setAttribute("role", "status");
  dom.createDiv({ cls: "bob-sase-foot", text: "Starting SASE…" });
  return { dom, getCoords: saseAnchor(controller) };
}
