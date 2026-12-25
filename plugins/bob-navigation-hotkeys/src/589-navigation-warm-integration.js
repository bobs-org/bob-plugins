// Navigation warm candidate integration (phase navigation).
//
// One plugin-level warm reader reuses verified note snapshots across
// dependency recovery and the dependency/relation stage fallbacks. The
// reader never writes; every consumer keeps its write guards and falls
// back to the standalone full scan when the inventory is unavailable or
// incomplete (the phase GUARD).

function navigationWarmListEligiblePaths(plugin) {
  try {
    const vault = plugin && plugin.app && plugin.app.vault;
    if (!vault || typeof vault.getMarkdownFiles !== "function") {
      return null;
    }
    const out = [];
    for (const file of vault.getMarkdownFiles() || []) {
      const normalized = normalizeVaultRelativePath(file && file.path);
      if (normalized && /\.md$/i.test(normalized) && !isConflictsNotePath(normalized)) {
        out.push(normalized);
      }
    }
    return out;
  } catch (_error) {
    return null;
  }
}

function navigationWarmReadMetadataHint(plugin, path) {
  try {
    const app = plugin && plugin.app;
    const cache = app && app.metadataCache;
    if (!cache || typeof cache.getFileCache !== "function") {
      return null;
    }
    const vault = app && app.vault;
    const file =
      vault && typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(path)
        : null;
    if (!file) {
      return null;
    }
    const fileCache = cache.getFileCache(file);
    if (!fileCache || typeof fileCache !== "object") {
      return null;
    }
    const listItems = fileCache.listItems;
    const blocks = fileCache.blocks;
    const links = fileCache.links;
    const embeds = fileCache.embeds;
    return {
      hasListItems: Array.isArray(listItems) && listItems.length > 0,
      hasBlocks:
        blocks && typeof blocks === "object"
          ? Object.keys(blocks).length > 0
          : false,
      hasLinks:
        (Array.isArray(links) && links.length > 0) ||
        (Array.isArray(embeds) && embeds.length > 0),
    };
  } catch (_error) {
    return null;
  }
}

function navigationWarmRecognizeContent(text, path) {
  const source = String(text == null ? "" : text);
  const snapshot = createDependencyNoteSnapshot(source);
  return { text: source, snapshot, path: normalizeVaultRelativePath(path) };
}

function navigationWarmCollectOpenBuffers(plugin) {
  try {
    const buffers = getOpenMarkdownBufferContents(plugin && plugin.app);
    if (buffers instanceof Map) {
      return buffers;
    }
  } catch (_error) {
    // Fall through to an empty map.
  }
  return new Map();
}

async function navigationWarmReadContent(plugin, path) {
  const app = plugin && plugin.app;
  const vault = app && app.vault;
  if (!vault) {
    throw new Error(`vault unavailable: ${path}`);
  }
  const file =
    typeof vault.getAbstractFileByPath === "function"
      ? vault.getAbstractFileByPath(path)
      : null;
  if (!file) {
    throw new Error(`note disappeared before read: ${path}`);
  }
  if (typeof vault.cachedRead === "function") {
    return String(await vault.cachedRead(file));
  }
  if (typeof vault.read === "function") {
    return String(await vault.read(file));
  }
  throw new Error(`note could not be read: ${path}`);
}

function navigationWarmPrioritize(hint) {
  try {
    if (hint && hint.hasListItems === true) {
      return 2;
    }
    if (hint && hint.hasBlocks === true) {
      return 1;
    }
    if (hint && hint.hasLinks === true) {
      return 0.5;
    }
  } catch (_error) {
    // Fall through to zero.
  }
  return 0;
}

class BobNavigationHotkeysWarmCandidatesMixin {
  getNavigationWarmReader() {
    try {
      if (!this._navigationWarmReader) {
        const plugin = this;
        this._navigationWarmReader = createWarmCandidateReader({
          listEligiblePaths: () => navigationWarmListEligiblePaths(plugin),
          readMetadataHint: (path) =>
            navigationWarmReadMetadataHint(plugin, path),
          recognizeContent: (text, path) =>
            navigationWarmRecognizeContent(text, path),
          collectOpenBuffers: () => navigationWarmCollectOpenBuffers(plugin),
          readContent: (path) => navigationWarmReadContent(plugin, path),
          shouldAbort: () => {
            try {
              const check = plugin && plugin._navigationWarmAbortCheck;
              return typeof check === "function" ? check() === true : false;
            } catch (_error) {
              return false;
            }
          },
          prioritize: (hint) => navigationWarmPrioritize(hint),
        });
        this._navigationWarmAttachedApp = null;
      }
      const reader = this._navigationWarmReader;
      const app = this && this.app;
      if (app && this._navigationWarmAttachedApp !== app) {
        try {
          reader.attach(app);
        } catch (_error) {
          // Older harnesses lack event APIs; explicit invalidation still
          // keeps the reader conservative.
        }
        this._navigationWarmAttachedApp = app;
      }
      return reader;
    } catch (_error) {
      return null;
    }
  }

  resetNavigationWarmReaderForTests() {
    try {
      if (this._navigationWarmReader) {
        this._navigationWarmReader.unload();
      }
    } catch (_error) {
      // Best effort.
    }
    this._navigationWarmReader = null;
    this._navigationWarmAttachedApp = null;
    this._navigationWarmAbortCheck = null;
  }

  unloadNavigationWarmReader() {
    try {
      if (this._navigationWarmReader) {
        this._navigationWarmReader.unload();
      }
    } catch (_error) {
      // Best effort during unload.
    }
    this._navigationWarmReader = null;
    this._navigationWarmAttachedApp = null;
    this._navigationWarmAbortCheck = null;
  }

  navigationWarmSnapshotsFromFacts(facts) {
    const snapshots = new Map();
    try {
      for (const [rawPath, fact] of facts || []) {
        const path = normalizeVaultRelativePath(rawPath);
        if (!path || snapshots.has(path)) {
          continue;
        }
        const snapshot =
          fact && fact.snapshot ? fact.snapshot : fact && fact.text !== undefined
            ? createDependencyNoteSnapshot(fact.text)
            : null;
        if (snapshot) {
          snapshots.set(path, snapshot);
        }
      }
    } catch (_error) {
      // Best effort: callers fall back to the full scan.
    }
    return snapshots;
  }

  navigationWarmContentsFromFacts(facts) {
    const contents = new Map();
    try {
      for (const [rawPath, fact] of facts || []) {
        const path = normalizeVaultRelativePath(rawPath);
        if (!path || contents.has(path)) {
          continue;
        }
        if (fact && typeof fact.text === "string") {
          contents.set(path, fact.text);
        } else if (fact && fact.snapshot && typeof fact.snapshot.text === "string") {
          contents.set(path, fact.snapshot.text);
        }
      }
    } catch (_error) {
      // Best effort.
    }
    return contents;
  }

  // Warm-first recovery contents. Returns a Map on a complete warm hit,
  // or null when the caller should run the legacy full scan (unavailable,
  // incomplete, superseded, aborted, or any error). Open buffers and the
  // explicit source overlay last, matching the legacy override order.
  async readDependencyRecoveryVaultContentsFromWarm(sourcePath, sourceContent) {
    const reader = this.getNavigationWarmReader();
    if (!reader) {
      return null;
    }
    const explicitSources = new Map();
    const source = normalizeVaultRelativePath(sourcePath);
    if (source) {
      explicitSources.set(source, String(sourceContent || ""));
    }
    for (let attempt = 0; attempt < 2; attempt += 1) {
      let result = null;
      try {
        result = await reader.ensureContentInventory({ explicitSources });
      } catch (_error) {
        return null;
      }
      if (!result || result.aborted === true || result.superseded === true) {
        if (result && result.superseded === true && attempt === 0) {
          continue;
        }
        return null;
      }
      if (result.unavailable === true || result.complete !== true) {
        return null;
      }
      const contents = this.navigationWarmContentsFromFacts(result.facts);
      if (source) {
        contents.set(source, String(sourceContent || ""));
      }
      return contents;
    }
    return null;
  }

  // Warm-first snapshot builder for the stage fallbacks. Returns a Map of
  // path to dependency snapshot on a complete hit, or null when the caller
  // should run the legacy scan. The owner's live content overlays last so
  // CURRENT rows match the open editor even when it changed mid-pass.
  async readWarmDependencySnapshotsForStage(ownerPath, ownerContent, abortCheck) {
    const reader = this.getNavigationWarmReader();
    if (!reader) {
      return null;
    }
    const explicitSources = new Map();
    const owner = normalizeVaultRelativePath(ownerPath);
    if (owner) {
      explicitSources.set(owner, String(ownerContent || ""));
    }
    const previousAbort = this._navigationWarmAbortCheck;
    if (typeof abortCheck === "function") {
      this._navigationWarmAbortCheck = abortCheck;
    }
    try {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        let result = null;
        try {
          result = await reader.ensureContentInventory({ explicitSources });
        } catch (_error) {
          return null;
        }
        if (!result || result.aborted === true) {
          return null;
        }
        if (result.superseded === true) {
          if (attempt === 0) {
            continue;
          }
          return null;
        }
        if (result.unavailable === true || result.complete !== true) {
          return null;
        }
        const snapshots = this.navigationWarmSnapshotsFromFacts(result.facts);
        // Re-overlay live buffers before publication: the editor may have
        // changed while the pass yielded, and open text always wins.
        try {
          for (const [path, content] of this.collectStageBufferNotes()) {
            const normalized = normalizeVaultRelativePath(path || "");
            if (!normalized) {
              continue;
            }
            try {
              snapshots.set(
                normalized,
                createDependencyNoteSnapshot(String(content || "")),
              );
            } catch (_parseError) {
              // Keep the warm snapshot already prepared.
            }
          }
        } catch (_error) {
          // Best effort: warm snapshots stay in place.
        }
        if (owner) {
          try {
            snapshots.set(
              owner,
              createDependencyNoteSnapshot(String(ownerContent || "")),
            );
          } catch (_parseError) {
            // Keep the warm snapshot already prepared.
          }
          // The live editor may have moved again after the pass: prefer
          // the freshest buffer content when one is available.
          try {
            const live = this.collectStageBufferNotes(owner).get(owner);
            if (typeof live === "string") {
              snapshots.set(owner, createDependencyNoteSnapshot(live));
            }
          } catch (_error) {
            // Best effort.
          }
        }
        return snapshots;
      }
      return null;
    } finally {
      this._navigationWarmAbortCheck = previousAbort;
    }
  }

  // Warm-first body for `refreshVaultDependencyStage`. Returns true when
  // the warm path handled the request (painted or correctly skipped an
  // obsolete generation); false when the caller should run the legacy
  // standalone scan. Keeps the 590 fragment under the 1000-line cap.
  async tryRefreshVaultDependencyStageFromWarm(modal, stage, isLive) {
    try {
      if (typeof this.readWarmDependencySnapshotsForStage !== "function") {
        return false;
      }
      const ownerContent =
        modal && modal.editor && typeof modal.editor.getValue === "function"
          ? String(modal.editor.getValue() || "")
          : "";
      const warmed = await this.readWarmDependencySnapshotsForStage(
        stage && stage.dependent ? stage.dependent.path : "",
        ownerContent,
        () => {
          try {
            return isLive() !== true;
          } catch (_error) {
            return false;
          }
        },
      );
      if (!(warmed instanceof Map)) {
        return false;
      }
      if (isLive() !== true) {
        return true;
      }
      const parentLines =
        Array.isArray(stage.parentLines) && stage.parentLines.length > 0
          ? stage.parentLines.slice()
          : [stage.dependent.line];
      const request = {
        filePath: stage.dependent.path,
        content: ownerContent,
        parentLines,
        dependencyValueSets: stage.sourceValueSets,
      };
      const fresh = this.buildVaultDependencyStageFromSnapshots(
        warmed,
        request,
        { ready: false, tasks: [] },
      );
      fresh.refreshOf = stage;
      fresh.cacheReady = true;
      if (isLive() !== true) {
        return true;
      }
      modal.applyVaultStageItems(fresh);
      return true;
    } catch (_error) {
      return false;
    }
  }
}
