function bobRefUriParam(params, key) {
  if (!params || typeof params !== "object") {
    return "";
  }
  const raw = params[key];
  if (Array.isArray(raw)) {
    return raw.length === 1 && raw[0] != null ? String(raw[0]) : "";
  }
  return raw == null ? "" : String(raw);
}

function bobRefUriReferenceFile(file) {
  const notePath = String((file && file.path) || "").replace(/\\/g, "/");
  return /^ref\/.+\.md$/i.test(notePath) &&
    !notePath.split("/").some((part) => part.toLowerCase() === "ref_history");
}

class BobNavigationHotkeysBobRefUriMixin {
  async openBobRefUri(params = {}) {
    const rawSource = bobRefUriParam(params, "src");
    const source = /^[0-9a-f]{12}$/.test(rawSource) ? rawSource : "";
    // Obsidian has already percent-decoded this value; decoding again would
    // change IDs that legitimately contain percent escapes.
    const id = bobRefUriParam(params, "id").trim();
    const rawPage = bobRefUriParam(params, "page");
    const pageValue = /^[0-9]+$/.test(rawPage) ? Number(rawPage) : NaN;
    const page = Number.isSafeInteger(pageValue) && pageValue > 0 ? pageValue : null;
    const files = this.app?.vault?.getMarkdownFiles?.() || [];
    const metadataCache = this.app?.metadataCache;
    const cache = (file) =>
      metadataCache?.getFileCache?.(file)?.frontmatter || {};
    const referenceFiles = files.filter(bobRefUriReferenceFile);

    // source_markdown points into the immutable, content-addressed source
    // store. The note stem and frontmatter id can change after a rename.
    let match = source
      ? referenceFiles.find((file) => {
          const pointer = String(cache(file).source_markdown || "");
          return pointer.includes(`--${source}/`);
        })
      : null;

    if (!match && id) {
      match =
        referenceFiles.find((file) => String(cache(file).id || "").trim() === id) ||
        referenceFiles.find((file) => file.basename === id) ||
        referenceFiles.find((file) => file.path === `ref/${id}.md`);
    }

    if (!match) {
      new Notice(`Bob: reference not found (${id || source})`);
      return false;
    }

    const frontmatter = cache(match);
    const sourcePdf =
      typeof frontmatter.source_pdf === "string" ? frontmatter.source_pdf.trim() : "";
    if (sourcePdf && typeof this.openReferencePdfPath === "function") {
      return page === null
        ? this.openReferencePdfPath(sourcePdf)
        : this.openReferencePdfPath(sourcePdf, { page });
    }

    const workspace = this.app?.workspace;
    try {
      const leaf = typeof workspace?.getLeaf === "function" ? workspace.getLeaf(false) : null;
      if (leaf && typeof leaf.openFile === "function") {
        await leaf.openFile(match);
        return true;
      }
      if (typeof workspace?.openLinkText === "function") {
        await workspace.openLinkText(match.path, "", false);
        return true;
      }
    } catch (_error) {
      return false;
    }
    return false;
  }
}
