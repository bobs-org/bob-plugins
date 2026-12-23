function saseLive(state) {
  return editorLivePreviewField && state.field(editorLivePreviewField, false);
}

// Multi-line replacements must come from a direct decoration source. Give
// these priority over Obsidian's own Live Preview code-block widget.
function saseCardField(plugin, refresh) {
  const { StateField, Prec } = require("@codemirror/state");
  const { EditorView, Decoration, WidgetType } = require("@codemirror/view");
  class RecipeWidget extends WidgetType {
    constructor(data) {
      super();
      this.data = data;
    }
    eq(other) { return saseSameCard(this.data, other.data); }
    toDOM(view) {
      const root = view.dom.ownerDocument.createElement("div");
      root.className = "bob-sase-widget";
      this.updateDOM(root, view);
      return root;
    }
    updateDOM(root, view) {
      root.style.paddingInlineStart = this.data.fence.contentColumn + "ch";
      saseRenderCard(root, this.data, view);
      return true;
    }
  }

  // Obsidian's own code preview starts at the marker. While the user is
  // editing the list prefix, leave just that prefix outside our replacement.
  const cardStart = (selection, fence) => {
    const marker = fence.from + fence.containerPrefix.length;
    let start = fence.from;
    for (const range of selection.ranges) {
      if (range.from > fence.to || range.to < fence.from) continue;
      if (range.to >= marker) return null;
      start = marker;
    }
    return start;
  };
  const build = state => {
    if (!saseLive(state)) return Decoration.none;
    const path = saseEditorPath(state);
    const ranges = [];
    for (const fence of plugin.fences(state.doc)) {
      const start = cardStart(state.selection, fence);
      if (start == null) continue;
      ranges.push(Decoration.replace({
        widget: new RecipeWidget(saseCardData(plugin, path, fence, saseTodos(plugin, state.doc, fence))),
        block: true,
      }).range(start, fence.to));
    }
    return ranges.length ? Decoration.set(ranges) : Decoration.none;
  };
  return StateField.define({
    create: build,
    update(value, tr) {
      if (tr.docChanged || saseLive(tr.startState) !== saseLive(tr.state) || tr.effects.some(e => e.is(refresh))) {
        return build(tr.state);
      }
      if (tr.selection && saseLive(tr.state) && plugin.fences(tr.newDoc).some(fence =>
        cardStart(tr.startState.selection, fence) !== cardStart(tr.newSelection, fence))) return build(tr.state);
      return value;
    },
    provide: field => Prec.highest(EditorView.decorations.from(field)),
  });
}

// A Reading View section can contain many identical payloads and nested
// decoys. Match the owning LI for bare fences, the opener LI for bullets.
// Obsidian's data-line is section-relative, but LSP URIs use file lines.
function saseReadingIndex(info) {
  const lines = info.text.split(/\r?\n/);
  const base = lines.length === info.lineEnd - info.lineStart + 1 ? info.lineStart : 0;
  const index = new Map();
  for (const fence of saseFences(info.text)) {
    const entry = base ? {
      ...fence, base, ownerIndex: fence.ownerIndex + base, openIndex: fence.openIndex + base,
      closeIndex: fence.closeIndex + base,
    } : fence;
    index.set(entry.list ? entry.openIndex : entry.ownerIndex, entry);
  }
  return index;
}

function saseReadingCard(plugin, source, el, ctx) {
  const li = el.parentElement?.matches("li[data-line]") ? el.parentElement : null;
  const info = li && ctx.getSectionInfo(el);
  let fence;
  if (typeof info?.text === "string") {
    // Reuse the index for all processors in the same render pass.
    if (plugin.reading?.text !== info.text || plugin.reading?.lineStart !== info.lineStart) {
      plugin.reading = { text: info.text, lineStart: info.lineStart, index: saseReadingIndex(info) };
      queueMicrotask(() => { plugin.reading = null; });
    }
    fence = plugin.reading.index.get(info.lineStart + Number(li.dataset.line));
  }
  if (!fence) {
    el.createEl("pre").createEl("code", { cls: "language-sase", text: source });
    return;
  }

  // Tasks preserves nested lists but can replace the other direct children
  // of a task LI. Give bare recipes the same slot as bulleted ones.
  if (!fence.list) {
    const list = el.ownerDocument.createElement("ul");
    list.className = "bob-sase-list";
    list.setAttribute("role", "presentation");
    el.replaceWith(list);
    list.createEl("li", { attr: { role: "presentation" } }).append(el);
  }
  let previous;
  const paint = () => {
    const data = saseCardData(plugin, ctx.sourcePath, fence, saseTodos(plugin, info.text, fence, fence.base));
    if (saseSameCard(previous, data)) return;
    saseRenderCard(el, data);
    previous = data;
  };
  const child = new MarkdownRenderChild(el);
  child.register(() => plugin.readingCards.delete(paint));
  ctx.addChild(child);
  plugin.readingCards.add(paint);
  paint();
}
