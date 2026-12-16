// Read-only landing for links baked into bob-rendered PDFs.
class BobNavigationHotkeysBobRefUriMixin {
  async openBobRefUri(params = {}) {
    const source = String(params.src || "").trim();
    const id = String(params.id || "").trim();
    const files = this.app?.vault?.getMarkdownFiles?.() || [];
    const cache = (file) => this.app?.metadataCache?.getFileCache?.(file)?.frontmatter || {};
    // Source is the stable identity; id is a fallback for legacy/moved references.
    let match = source
      ? files.find((file) => String(cache(file).source_pdf || "").replace(/^\//, "") === source.replace(/^\//, ""))
      : null;
    if (!match && id) {
      match = files.find((file) => file.basename === id || file.path === `ref/${id}.md` || cache(file).id === id);
    }
    if (!match) {
      new Notice(`Reference not found${source ? `: ${source}` : id ? `: ${id}` : ""}`);
      return false;
    }
    const pdfPath = String(cache(match).source_pdf || "").trim();
    if (!pdfPath) {
      new Notice(`Reference has no source_pdf: ${match.path}`);
      return false;
    }
    return this.openReferencePdfPath(pdfPath);
  }
}
