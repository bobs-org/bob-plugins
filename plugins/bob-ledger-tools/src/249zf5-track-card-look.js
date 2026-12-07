// Track Card numbered-heading look: Reading wraps stored tokens, while the
// Live Preview surface uses CodeMirror marks built with the card's decor set.
class BobLedgerToolsTrackCardLookMixin {
  trackCardSetupSecnoLook() {
    try {
      if (typeof this.registerMarkdownPostProcessor === "function") {
        this.registerMarkdownPostProcessor((el, ctx) => this.trackCardApplyReadingSecnos(el, ctx), 50);
      }
    } catch (_) {}
  }

  trackCardApplyReadingSecnos(el, ctx) {
    trackCardSecnoUnwrap(el);
    try {
      const path = trackCardPath(ctx?.sourcePath);
      if (!path) return;
      const frontmatter = this.trackCardFrontmatter(path);
      if (!trackCardNumberingEnabled(frontmatter)
        || !this.trackCardEligible(path, frontmatter)) return;
      const file = this.app?.vault?.getAbstractFileByPath?.(path);
      const entry = file ? this.app?.metadataCache?.getFileCache?.(file) : null;
      const headings = Array.isArray(entry?.headings) ? entry.headings : [];
      const links = Array.isArray(entry?.links) ? entry.links : [];
      const rows = trackCardMemberRows(headings, links, frontmatter);
      const byLine = new Map(rows.filter((row) => row?.number && Number.isInteger(row.line))
        .map((row) => [row.line, row.number]));
      if (!byLine.size || typeof ctx?.getSectionInfo !== "function") return;
      const elements = Array.from(el?.querySelectorAll?.("h2, h3, h4, h5, h6") || []);
      for (const heading of elements) {
        let line = null;
        try { line = Number(ctx.getSectionInfo(heading)?.lineStart); } catch (_) {}
        const token = Number.isInteger(line) ? byLine.get(line) : null;
        if (token) trackCardSecnoWrapHeading(heading, token, el?.ownerDocument);
      }
    } catch (_) {}
  }

  trackCardClearReadingSecnos() {
    const roots = new Set();
    try {
      const workspace = this.app?.workspace;
      for (const leaf of workspace?.getLeavesOfType?.("markdown") || []) {
        const view = leaf?.view;
        roots.add(view?.previewMode?.containerEl || view?.containerEl || null);
      }
      roots.add(workspace?.containerEl || null);
      roots.add(this.app?.containerEl || null);
      if (typeof document !== "undefined") roots.add(document);
    } catch (_) {}
    for (const root of roots) trackCardSecnoUnwrap(root);
  }
}
