const ARTICLE_PARAGRAPH_JOINED_MARKER = true;
const ARTICLE_PARAGRAPH_READING_MEMO_MAX = 24;
const ARTICLE_PARAGRAPH_READING_RERENDER_MS = 40;

function articleParagraphLineDecorations(text) {
  const roles = articleParagraphRoles(text);
  const { lines, starts } = articleLineStartOffsets(text);
  const decorations = [];
  for (const [index, role] of roles) {
    if (role !== "indent" && !(ARTICLE_PARAGRAPH_JOINED_MARKER && role === "joined")) continue;
    if (index < 0 || index >= lines.length) continue;
    decorations.push({
      line: index + 1,
      from: starts[index],
      className: role === "indent" ? "bob-prose-indent" : "bob-prose-joined",
    });
  }
  decorations.sort((left, right) => left.from - right.from);
  return decorations;
}

BobArticlesPlugin.prototype.articleParagraphFileForCmView = function articleParagraphFileForCmView(view) {
  try {
    if (ArticleEditorInfoField && view && view.state) {
      const info = view.state.field(ArticleEditorInfoField);
      if (info && info.file) return info.file;
    }
  } catch (_error) {
    // Fall through to the workspace view lookup.
  }
  const workspace = this.app && this.app.workspace;
  try {
    if (workspace && typeof workspace.getLeavesOfType === "function") {
      for (const leaf of workspace.getLeavesOfType("markdown")) {
        const markdownView = leaf && leaf.view;
        if (markdownView && markdownView.editor && markdownView.editor.cm === view) return markdownView.file || null;
      }
    }
  } catch (_error) {
    // Fall through to the active view.
  }
  const active = this.articleActiveMarkdownView();
  return active && active.editor && active.editor.cm === view ? active.file || null : null;
};

BobArticlesPlugin.prototype.articleParagraphIsProseView = function articleParagraphIsProseView(view) {
  try {
    const file = this.articleParagraphFileForCmView(view);
    return Boolean(file && articleHasArticleType(this.articleFrontmatter(file)));
  } catch (_error) {
    return false;
  }
};

BobArticlesPlugin.prototype.articleRememberParagraphViewStatus = function articleRememberParagraphViewStatus(view, isProse) {
  const cm = view && view.editor && view.editor.cm;
  if (!cm || (typeof cm !== "object" && typeof cm !== "function")) return;
  if (!(this.articleParagraphViewStatuses instanceof WeakMap)) this.articleParagraphViewStatuses = new WeakMap();
  this.articleParagraphViewStatuses.set(cm, Boolean(isProse));
};

BobArticlesPlugin.prototype.articleRefreshParagraphViewStatus = function articleRefreshParagraphViewStatus(markdownView, isProse) {
  const cm = markdownView && markdownView.editor && markdownView.editor.cm;
  if (!cm || typeof cm.dispatch !== "function") return;
  if (!(this.articleParagraphViewStatuses instanceof WeakMap)) this.articleParagraphViewStatuses = new WeakMap();
  const next = Boolean(isProse);
  const previous = this.articleParagraphViewStatuses.get(cm);
  if (previous === next) return;
  this.articleParagraphViewStatuses.set(cm, next);
  try { cm.dispatch({}); } catch (_error) { /* The next editor update will recheck the type. */ }
};

BobArticlesPlugin.prototype.articleBuildParagraphDecorations = function articleBuildParagraphDecorations(view, isProse) {
  try {
    if (!ArticleDecoration) return null;
    if (!isProse) return ArticleDecoration.none;
    if (!ArticleRangeSetBuilder) return ArticleDecoration.none;
    const text = view && view.state && view.state.doc && typeof view.state.doc.toString === "function"
      ? view.state.doc.toString()
      : "";
    const ranges = articleParagraphLineDecorations(text);
    if (!ranges.length) return ArticleDecoration.none;
    const builder = new ArticleRangeSetBuilder();
    for (const range of ranges) {
      const lineFrom = view.state.doc.line(range.line).from;
      builder.add(lineFrom, lineFrom, ArticleDecoration.line({ class: range.className }));
    }
    return builder.finish();
  } catch (_error) {
    return ArticleDecoration && ArticleDecoration.none;
  }
};

BobArticlesPlugin.prototype.articleCreateParagraphExtension = function articleCreateParagraphExtension() {
  if (!ArticleViewPlugin || typeof ArticleViewPlugin.fromClass !== "function" || !ArticleDecoration) return null;
  const plugin = this;
  const ParagraphPlugin = class {
    constructor(view) {
      this.isProse = plugin.articleParagraphIsProseView(view);
      plugin.articleRememberParagraphViewStatus(view, this.isProse);
      this.decorations = plugin.articleBuildParagraphDecorations(view, this.isProse);
    }

    update(update) {
      const isProse = plugin.articleParagraphIsProseView(update.view);
      if (isProse !== this.isProse || update.docChanged) {
        this.isProse = isProse;
        plugin.articleRememberParagraphViewStatus(update.view, isProse);
        this.decorations = plugin.articleBuildParagraphDecorations(update.view, isProse);
      }
    }
  };
  const extension = ArticleViewPlugin.fromClass(ParagraphPlugin, {
    decorations: (value) => value.decorations || ArticleDecoration.none,
  });
  if (ArticlePrec && typeof ArticlePrec.high === "function") return ArticlePrec.high(extension);
  return extension;
};

BobArticlesPlugin.prototype.articleParagraphRolesForReading = function articleParagraphRolesForReading(text) {
  if (!(this.articleReadingParagraphMemo instanceof Map)) this.articleReadingParagraphMemo = new Map();
  const source = String(text || "");
  if (this.articleReadingParagraphMemo.has(source)) {
    const roles = this.articleReadingParagraphMemo.get(source);
    this.articleReadingParagraphMemo.delete(source);
    this.articleReadingParagraphMemo.set(source, roles);
    return roles;
  }
  const roles = articleParagraphRoles(source);
  this.articleReadingParagraphMemo.set(source, roles);
  while (this.articleReadingParagraphMemo.size > ARTICLE_PARAGRAPH_READING_MEMO_MAX) {
    this.articleReadingParagraphMemo.delete(this.articleReadingParagraphMemo.keys().next().value);
  }
  return roles;
};

BobArticlesPlugin.prototype.articleParagraphFileForReadingPath = function articleParagraphFileForReadingPath(path, ctx) {
  if (ctx && ctx.file && ctx.file.path === path) return ctx.file;
  try {
    const vault = this.app && this.app.vault;
    if (vault && typeof vault.getAbstractFileByPath === "function") return vault.getAbstractFileByPath(path);
  } catch (_error) {
    return null;
  }
  return null;
};

BobArticlesPlugin.prototype.articleScheduleReadingParagraphRerender = function articleScheduleReadingParagraphRerender(path, signature) {
  if (!path) return;
  if (!(this.articleReadingParagraphSignatures instanceof Map)) this.articleReadingParagraphSignatures = new Map();
  let seen = this.articleReadingParagraphSignatures.get(path);
  if (!seen) {
    seen = new Set();
    this.articleReadingParagraphSignatures.set(path, seen);
  }
  if (seen.has(signature)) return;
  seen.add(signature);
  while (seen.size > 128) seen.delete(seen.values().next().value);

  if (!(this.articleReadingParagraphTimers instanceof Map)) this.articleReadingParagraphTimers = new Map();
  const previous = this.articleReadingParagraphTimers.get(path);
  if (previous) clearTimeout(previous);
  const timer = setTimeout(() => {
    this.articleReadingParagraphTimers.delete(path);
    this.articleRefreshReadingParagraphViews(path);
  }, ARTICLE_PARAGRAPH_READING_RERENDER_MS);
  this.articleReadingParagraphTimers.set(path, timer);
};

BobArticlesPlugin.prototype.articleRefreshReadingParagraphViews = function articleRefreshReadingParagraphViews(path) {
  const workspace = this.app && this.app.workspace;
  if (!workspace || typeof workspace.getLeavesOfType !== "function") return;
  for (const leaf of workspace.getLeavesOfType("markdown")) {
    const view = leaf && leaf.view;
    if (!view || !view.file || view.file.path !== path) continue;
    let mode = "";
    try { mode = typeof view.getMode === "function" ? view.getMode() : ""; }
    catch (_error) { mode = ""; }
    const preview = view.previewMode;
    if (mode !== "preview" || !preview || typeof preview.rerender !== "function") continue;
    try { preview.rerender(true); } catch (_error) { /* Obsidian will render on the next view update. */ }
  }
};

BobArticlesPlugin.prototype.articleRenderReadingParagraphs = function articleRenderReadingParagraphs(el, ctx) {
  if (!el || !ctx || typeof ctx.sourcePath !== "string" || !ctx.sourcePath) return;
  const path = ctx.sourcePath;
  const file = this.articleParagraphFileForReadingPath(path, ctx);
  if (!file || !articleHasArticleType(this.articleFrontmatter(file))) return;

  let info = null;
  try { info = typeof ctx.getSectionInfo === "function" ? ctx.getSectionInfo(el) : null; }
  catch (_error) { info = null; }
  if (!info || typeof info.text !== "string" || !Number.isInteger(info.lineStart)) return;

  const roles = this.articleParagraphRolesForReading(info.text);
  const indentLines = [];
  for (const [line, role] of roles) if (role === "indent") indentLines.push(line);
  const signature = indentLines.join(",");
  this.articleScheduleReadingParagraphRerender(path, signature);

  let paragraph = null;
  const tagName = String(el.tagName || "").toLowerCase();
  if (tagName === "p") paragraph = el;
  if (!paragraph && el.children) {
    for (const child of el.children) {
      if (String(child && child.tagName || "").toLowerCase() === "p") {
        paragraph = child;
        break;
      }
    }
  }
  if (!paragraph && typeof el.querySelector === "function") {
    try { paragraph = el.querySelector("p"); } catch (_error) { paragraph = null; }
  }
  if (!paragraph || !paragraph.classList) return;
  const role = roles.get(info.lineStart);
  if (role === "indent") paragraph.classList.add("bob-prose-indent");
  else if (typeof paragraph.classList.remove === "function") paragraph.classList.remove("bob-prose-indent");
};

