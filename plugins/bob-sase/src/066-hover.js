// MarkupContent is what sase lsp sends. Older peers may return MarkedString
// arrays with a separate code signature. The caller unloads the component.
function saseMarkdown(plugin, path, contents, parent) {
  const component = new Component();
  component.load();
  for (const part of Array.isArray(contents) ? contents : [contents]) {
    const value = typeof part === "string" ? part : part?.value;
    if (!value) continue;
    if (part.language || part.kind === "plaintext") {
      parent.createEl(part.language ? "code" : "div", { text: value });
    } else {
      const body = parent.createDiv({ cls: "markdown-rendered" });
      MarkdownRenderer.render(plugin.app, value, body, path, component).catch(() => {
        body.textContent = value;
      });
    }
  }
  return component;
}

function saseHoverCard(plugin, path, contents, diagnostics, view, pos) {
  const dom = view.dom.ownerDocument.createElement("div");
  dom.className = "bob-sase-hover";
  for (const diagnostic of diagnostics) {
    const row = dom.createEl("div", { cls: diagnostic.severity === 1 ? "bob-sase-error" : "bob-sase-warning" });
    row.textContent = diagnostic.message;
  }
  if (diagnostics.length && !view.state.readOnly) {
    const button = dom.createEl("button", { text: "Quick fixes…", cls: "bob-sase-fixes" });
    button.addEventListener("mousedown", event => event.preventDefault());
    button.addEventListener("click", () => view.plugin(plugin.editor.assist)?.fix(pos));
  }
  const component = saseMarkdown(plugin, path, contents, dom);
  return { dom, destroy: () => component.unload() };
}

async function saseHover(plugin, view, pos) {
  const { state } = view;
  const path = saseEditorPath(state);
  const fence = plugin.fenceAt(view, pos);
  const document = saseDocument(plugin, path, fence);
  if (!document) return null;
  const { uri, version } = document;
  const position = sasePosition(fence, pos);
  const diagnostics = saseIssuesAt(fence, document.diagnostics, pos);
  let result;
  try {
    result = await plugin.documents.client.request("textDocument/hover",
      { textDocument: { uri }, position }, { key: "hover:" + uri, timeout: 3000 });
  } catch {
    return null;
  }
  if (plugin.unloaded || view.destroyed || view.state.doc !== state.doc ||
      path !== saseEditorPath(view.state) || document.version !== version ||
      view.state.field(plugin.editor.popup, false)?.open || document !== saseDocument(plugin, path, fence) || (!result?.contents && !diagnostics.length)) return null;
  const { start, end } = result?.range || {};
  const from = start && saseOffset(fence, start);
  const to = end && saseOffset(fence, end);
  const contains = from != null && to != null && from <= pos && pos <= to;
  return {
    document,
    pos: contains ? from : pos,
    end: contains ? to : pos,
    above: true,
    create: cm => saseHoverCard(plugin, path, result?.contents, diagnostics, cm, pos),
  };
}
