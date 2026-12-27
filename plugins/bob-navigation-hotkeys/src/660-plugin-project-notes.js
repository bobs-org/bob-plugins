class BobNavigationHotkeysProjectNoteMixin {

  async createProjectNoteFile(creatingFile, basename, options = {}) {
    const templaterPlugin = this.getTemplaterPlugin();
    if (!templaterPlugin) {
      new Notice("Templater is not available");
      return null;
    }

    const templateFile = this.getNoteTemplateFile(PROJECT_TEMPLATE_PATH);
    if (!templateFile) {
      new Notice("Project note template not found");
      return null;
    }

    const resolvedBasename =
      basename === undefined ||
      basename === null ||
      String(basename).trim() === ""
        ? this.getDefaultProjectNoteBasename(creatingFile)
        : basename;
    if (!resolvedBasename) {
      new Notice("Could not derive project note name");
      return null;
    }

    const folder =
      typeof this.app.vault.getRoot === "function"
        ? this.app.vault.getRoot()
        : "";

    const openAfterCreate =
      options && typeof options === "object" && options.open === false
        ? false
        : true;

    let createdFile = null;
    try {
      createdFile =
        await templaterPlugin.templater.create_new_note_from_template(
          templateFile,
          folder,
          resolvedBasename,
          openAfterCreate,
        );
    } catch (error) {
      new Notice("Could not create project note");
      return null;
    }

    if (!this.isMarkdownFile(createdFile)) {
      new Notice("Could not create project note");
      return null;
    }

    const parentLink = this.getFrontmatterWikiLinkToFile(creatingFile);
    try {
      // Templater owns every default, including type and status. Use the same
      // parent-only planner and editor/vault paths as Change parent.
      const editor = this.getOpenMarkdownEditorForPath(createdFile.path);
      const withParent = (content) => {
        const plan = planParentFrontmatterEdit(content, parentLink);
        if (!plan.ok) {
          throw new Error(plan.reason);
        }
        return plan.content;
      };
      if (editor && typeof editor.getValue === "function") {
        const before = editor.getValue();
        const after = withParent(before);
        if (after !== before && !applyEditorContentTransaction(editor, before, after)) {
          throw new Error("Editor write failed");
        }
      } else {
        await this.app.vault.process(createdFile, withParent);
      }
    } catch (error) {
      new Notice("Could not set project parent");
      return null;
    }

    const cache = this.app.metadataCache.getFileCache(createdFile);
    if (!this.getFrontmatterLinks(cache && cache.frontmatter, "type").includes("project")) {
      new Notice('Project template should set type: "[[project]]"; check the created note');
    }

    return createdFile;
  }

  getRootMarkdownBasenames() {
    const vault = this.app && this.app.vault;
    if (!vault || typeof vault.getMarkdownFiles !== "function") {
      return null;
    }

    let markdownFiles;
    try {
      markdownFiles = vault.getMarkdownFiles();
    } catch (error) {
      return null;
    }

    if (!Array.isArray(markdownFiles)) {
      return null;
    }

    const basenames = new Set();
    for (const file of markdownFiles) {
      const path = getVaultRelativeFilePath(file);
      if (!path || path.includes("/") || !this.isMarkdownFile(file)) {
        continue;
      }

      const basename =
        typeof file.basename === "string" && file.basename
          ? file.basename
          : getVaultPathBasenameWithoutExtension(path);
      if (basename) {
        basenames.add(basename);
      }
    }

    return basenames;
  }

  getDefaultProjectNoteBasename(creatingFile) {
    const sourceBasename =
      creatingFile &&
      typeof creatingFile.basename === "string" &&
      creatingFile.basename
        ? creatingFile.basename
        : getVaultPathBasenameWithoutExtension(
            creatingFile && creatingFile.path,
          );
    const rootBasenames = this.getRootMarkdownBasenames();
    if (!rootBasenames) {
      return null;
    }

    return getNextDefaultProjectBasename(sourceBasename, rootBasenames);
  }

  projectNoteBasenameExists(basename, sourceFile) {
    const targetBasename = String(basename || "").trim();
    if (!targetBasename) {
      return false;
    }

    const metadataCache = this.app.metadataCache;
    if (
      metadataCache &&
      typeof metadataCache.getFirstLinkpathDest === "function"
    ) {
      try {
        const existingFile = metadataCache.getFirstLinkpathDest(
          targetBasename,
          (sourceFile && sourceFile.path) || "",
        );
        if (this.isMarkdownFile(existingFile)) {
          return true;
        }
      } catch (error) {
        // Fall back to a direct root-path check below.
      }
    }

    if (
      !this.app.vault ||
      typeof this.app.vault.getAbstractFileByPath !== "function"
    ) {
      return false;
    }

    return this.isMarkdownFile(
      this.app.vault.getAbstractFileByPath(`${targetBasename}.md`),
    );
  }

  // Links to any of `blockIds` in `file`, from other notes and from itself.
  getProjectTaskBlockIdBacklinkRewrites(file, blockIds) {
    const metadataCache = this.app.metadataCache;
    if (
      !metadataCache ||
      typeof metadataCache.getBacklinksForFile !== "function"
    ) {
      return [];
    }

    try {
      const backlinks = metadataCache.getBacklinksForFile(file);
      return collectBlockIdsBacklinkRewrites(
        backlinks && backlinks.data,
        blockIds,
      );
    } catch (error) {
      return [];
    }
  }

  // Links in the project note itself move with its rows, so they are left out.
  getProjectNoteBacklinkClassification(file, parentPath, blockIds) {
    const empty = Object.freeze({
      blockRewrites: Object.freeze([]),
      otherPaths: Object.freeze([]),
    });
    const metadataCache = this.app.metadataCache;
    if (
      !metadataCache ||
      typeof metadataCache.getBacklinksForFile !== "function"
    ) {
      return empty;
    }

    try {
      const backlinks = metadataCache.getBacklinksForFile(file);
      const classified = collectProjectNoteBacklinkClassification(
        backlinks && backlinks.data,
        parentPath,
        blockIds,
      );
      const filePath = normalizeVaultRelativePath(file && file.path);
      return Object.freeze({
        blockRewrites: Object.freeze(classified.blockRewrites.filter(
          (rewrite) => normalizeVaultRelativePath(rewrite.path) !== filePath,
        )),
        otherPaths: Object.freeze(
          classified.otherPaths.filter((path) => path !== filePath),
        ),
      });
    } catch (error) {
      return empty;
    }
  }

  // `blockId` is one target ID, or a Map from old to new IDs.
  async applyBlockIdLinkRewrites(rewrites, newBasename, blockId = "prj") {
    let updatedLinkCount = 0;
    let failedLinkCount = 0;
    const vault = this.app.vault;

    for (const rewrite of Array.isArray(rewrites) ? rewrites : []) {
      const originals = Array.isArray(rewrite && rewrite.originals)
        ? rewrite.originals
        : [];
      const file =
        vault &&
        typeof vault.getAbstractFileByPath === "function" &&
        rewrite &&
        rewrite.path
          ? vault.getAbstractFileByPath(rewrite.path)
          : null;
      if (!this.isMarkdownFile(file)) {
        failedLinkCount += originals.length || 1;
        continue;
      }

      const planned = planLinkOriginalReplacements(rewrite, newBasename, blockId);
      const { replacements } = planned;
      failedLinkCount += planned.failedLinkCount;

      if (replacements.length === 0) {
        continue;
      }

      let missing = [];
      try {
        await vault.process(file, (content) => {
          const result = replaceLinkOriginalsInContent(content, replacements);
          missing = result.missing;
          return result.content;
        });
      } catch (error) {
        failedLinkCount += replacements.length;
        continue;
      }

      updatedLinkCount += replacements.length - missing.length;
      failedLinkCount += missing.length;
    }

    return Object.freeze({
      updatedLinkCount,
      failedLinkCount,
      failed: failedLinkCount > 0,
    });
  }

  async readProjectPromotionCandidateContent(path, file, buffers) {
    const normalized = normalizeVaultRelativePath(path);
    if (buffers && !buffers.ambiguous && buffers.has(normalized)) {
      return String(buffers.get(normalized) || "");
    }
    const editor = this.getOpenMarkdownEditorForPath(normalized);
    if (editor && typeof editor.getValue === "function") {
      return String(editor.getValue() || "");
    }
    const vault = this.app && this.app.vault;
    const vaultFile =
      file ||
      (vault && typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(normalized)
        : null);
    if (!vault || !vaultFile) {
      return null;
    }
    try {
      if (typeof vault.cachedRead === "function") {
        return String((await vault.cachedRead(vaultFile)) || "");
      }
      if (typeof vault.read === "function") {
        return String((await vault.read(vaultFile)) || "");
      }
    } catch (error) {
      return null;
    }
    return null;
  }

  async writeProjectPromotionFileChange(path, file, before, after) {
    const normalized = normalizeVaultRelativePath(path);
    const editor = this.getOpenMarkdownEditorForPath(normalized);
    if (editor && typeof editor.getValue === "function") {
      if (String(editor.getValue() || "") !== before) {
        throw new Error(`Promotion preimage changed: ${normalized}`);
      }
      const applied = applyEditorContentTransaction(editor, before, after);
      if (!applied || String(editor.getValue() || "") !== after) {
        throw new Error(`Promotion editor write failed: ${normalized}`);
      }
      return;
    }
    const vault = this.app && this.app.vault;
    if (!vault || typeof vault.process !== "function" || !file) {
      throw new Error(`Vault content updates are unavailable: ${normalized}`);
    }
    let transformed = false;
    await vault.process(file, (content) => {
      if (String(content || "") !== before) {
        throw new Error(`Promotion preimage changed: ${normalized}`);
      }
      transformed = true;
      return after;
    });
    if (!transformed) {
      throw new Error(`Promotion file write failed: ${normalized}`);
    }
  }

}
