// Lazy, generation-stamped tree-note index for api.navGroups v1
// (bob-cli-ra engine). Installed beside BobLedgerToolsNavGroupsMixin: one
// in-memory table (`path -> { kind, lane, parent, label }`), a ring map, and
// a tour map per kind (and lane, for projects). Vault create/delete/rename
// bumps the generation; a metadata changed event recomputes that file and
// bumps only when kind, lane, parent, or label changed. Warm-up runs off
// the paint path at layout ready plus idle time. Synchronous, never throws,
// never writes, never spawns bob.

class BobLedgerToolsNavGroupsTreeMixin {
  setupNavGroupsTree() {
    if (this.navGroupsTreeSetupDone === true) return;
    this.navGroupsTreeSetupDone = true;
    if (typeof this.navGroupsTreeGeneration !== "number") this.navGroupsTreeGeneration = 0;
    this.navGroupsTreeTables = null;
    this.navGroupsTreeListeners = new Set();
    this.navGroupsTreeBuiltListeners = new Set();
    this.navGroupsTreeWarmScheduled = false;
    const bump = () => {
      try {
        if (typeof this.navGroupsTreeBumpGeneration === "function") this.navGroupsTreeBumpGeneration();
      } catch (_) {}
    };
    const watch = () => {
      const vault = this.app && this.app.vault;
      if (!vault || typeof vault.on !== "function" || typeof this.registerEvent !== "function") return;
      for (const event of ["create", "delete", "rename"]) {
        try {
          this.registerEvent(vault.on(event, () => bump()));
        } catch (_) {}
      }
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.on === "function") {
        try {
          this.registerEvent(metadataCache.on("changed", (file, _data, cache) => {
            try {
              if (typeof this.navGroupsTreeHandleChanged === "function") {
                this.navGroupsTreeHandleChanged(file, cache);
              }
            } catch (_) {}
          }));
        } catch (_) {}
      }
    };
    const workspace = this.app && this.app.workspace;
    if (workspace && typeof workspace.onLayoutReady === "function") {
      try {
        workspace.onLayoutReady(() => {
          watch();
          try {
            if (typeof this.navGroupsTreeScheduleWarm === "function") this.navGroupsTreeScheduleWarm();
          } catch (_) {}
        });
      } catch (_) {
        watch();
      }
    } else {
      watch();
    }
  }

  teardownNavGroupsTree() {
    this.navGroupsTreeTables = null;
    this.navGroupsTreeWarmScheduled = false;
    this.navGroupsTreeSetupDone = false;
    try {
      if (this.navGroupsTreeListeners && typeof this.navGroupsTreeListeners.clear === "function") {
        this.navGroupsTreeListeners.clear();
      }
    } catch (_) {}
    try {
      if (this.navGroupsTreeBuiltListeners && typeof this.navGroupsTreeBuiltListeners.clear === "function") {
        this.navGroupsTreeBuiltListeners.clear();
      }
    } catch (_) {}
  }

  navGroupsTreeBumpGeneration() {
    try {
      if (typeof this.navGroupsTreeGeneration !== "number") this.navGroupsTreeGeneration = 0;
      this.navGroupsTreeGeneration += 1;
      const listeners = this.navGroupsTreeListeners;
      if (listeners && typeof listeners.forEach === "function") {
        listeners.forEach((listener) => {
          try {
            if (typeof listener === "function") listener(this.navGroupsTreeGeneration);
          } catch (_) {}
        });
      }
      return this.navGroupsTreeGeneration;
    } catch (_) {
      return 0;
    }
  }

  navGroupsTreeOnChange(listener) {
    try {
      if (typeof listener !== "function") return () => {};
      if (!this.navGroupsTreeListeners || typeof this.navGroupsTreeListeners.add !== "function") {
        this.navGroupsTreeListeners = new Set();
      }
      this.navGroupsTreeListeners.add(listener);
      return () => {
        try {
          this.navGroupsTreeListeners.delete(listener);
        } catch (_) {}
      };
    } catch (_) {
      return () => {};
    }
  }

  navGroupsTreeNotifyBuilt() {
    try {
      const listeners = this.navGroupsTreeBuiltListeners;
      if (!listeners || typeof listeners.forEach !== "function") return;
      listeners.forEach((listener) => {
        try {
          if (typeof listener === "function") listener(this.navGroupsTreeGeneration);
        } catch (_) {}
      });
    } catch (_) {}
  }

  navGroupsTreeOnBuilt(listener) {
    try {
      if (typeof listener !== "function") return () => {};
      if (!this.navGroupsTreeBuiltListeners || typeof this.navGroupsTreeBuiltListeners.add !== "function") {
        this.navGroupsTreeBuiltListeners = new Set();
      }
      this.navGroupsTreeBuiltListeners.add(listener);
      return () => {
        try {
          this.navGroupsTreeBuiltListeners.delete(listener);
        } catch (_) {}
      };
    } catch (_) {
      return () => {};
    }
  }

  navGroupsTreeFileCache(file) {
    try {
      if (!file) return null;
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.getFileCache === "function") {
        const live = metadataCache.getFileCache(file);
        if (live != null) return live;
      }
      if (typeof propertyCardSettledFileCache === "function") {
        return propertyCardSettledFileCache(this.app, file);
      }
    } catch (_) {}
    return null;
  }

  navGroupsTreeResolveLink(target, fromPath) {
    try {
      const metadataCache = this.app && this.app.metadataCache;
      if (metadataCache && typeof metadataCache.getFirstLinkpathDest === "function") {
        const file = metadataCache.getFirstLinkpathDest(target, fromPath);
        if (file && typeof file.path === "string") return file.path;
      }
    } catch (_) {}
    return "";
  }

  navGroupsTreeTodayText() {
    try {
      if (typeof this.navGroupsTodayText === "function") return this.navGroupsTodayText() || "";
    } catch (_) {}
    return "";
  }

  navGroupsTreeBuildTables() {
    const empty = { nodes: new Map(), rings: new Map(), tours: new Map(), children: new Map() };
    try {
      let files = [];
      try {
        if (typeof this.navGroupsMarkdownFiles === "function") files = this.navGroupsMarkdownFiles() || [];
      } catch (_) {
        files = [];
      }
      const today = this.navGroupsTreeTodayText();
      const kindMemo = new Map();
      const kindOfType = (fm) => navGroupsTreeMemoizedKindOfType(kindMemo, fm);
      const classifyMemo = new Map();
      const nodes = new Map();
      for (const file of files) {
        try {
          const raw = file && typeof file.path === "string" ? file.path : "";
          if (!raw) continue;
          const node = navGroupsTreeNodeFor(raw, this.navGroupsTreeFileCache(file), today, kindOfType);
          if (node && node.path && !nodes.has(node.path)) nodes.set(node.path, node);
        } catch (_) {}
      }
      const resolveLink = (target, fromPath) => this.navGroupsTreeResolveLink(target, fromPath);
      navGroupsTreeResolveParents(nodes, resolveLink, classifyMemo);
      const rings = navGroupsTreeBuildRings(nodes);
      const children = navGroupsTreeBuildDirectChildren(nodes);
      return { nodes, rings, tours: navGroupsTreeBuildTours(nodes, rings), children };
    } catch (_) {
      return empty;
    }
  }

  navGroupsTreeEnsureBuilt() {
    try {
      if (typeof this.navGroupsTreeGeneration !== "number") this.navGroupsTreeGeneration = 0;
      const current = this.navGroupsTreeTables;
      if (current && current.builtGeneration === this.navGroupsTreeGeneration) return current;
      const built = this.navGroupsTreeBuildTables();
      this.navGroupsTreeTables = {
        nodes: built.nodes,
        rings: built.rings,
        tours: built.tours,
        children: built.children,
        directChildRows: new Map(),
        builtGeneration: this.navGroupsTreeGeneration,
      };
      try {
        if (typeof this.navGroupsTreeNotifyBuilt === "function") this.navGroupsTreeNotifyBuilt();
      } catch (_) {}
      return this.navGroupsTreeTables;
    } catch (_) {
      return { nodes: new Map(), rings: new Map(), tours: new Map(), children: new Map(), builtGeneration: 0 };
    }
  }

  // Read-only child accessor for the derived Prose cabinet. When the index
  // is cold or stale, schedule a warm and return null (no cabinet, no flash).
  // Otherwise return a frozen snapshot of the ring for (kind, parentPath) as
  // { path, label } rows, or a frozen empty array. Reuses the index's parent
  // resolution, exclusions, list-parent and cycle rejection, and ring order.
  // Synchronous, never throws, never writes, never spawns.
  navGroupsTreeChildrenOf(kind, parentPath) {
    try {
      if (typeof navGroupsTreeIsKind === "function" && !navGroupsTreeIsKind(kind)) {
        return Object.freeze([]);
      }
      let fresh = false;
      try {
        fresh = typeof this.navGroupsTreeTablesFresh === "function"
          ? this.navGroupsTreeTablesFresh() === true
          : false;
      } catch (_) {
        fresh = false;
      }
      if (!fresh) {
        try {
          if (typeof this.navGroupsTreeScheduleWarm === "function") this.navGroupsTreeScheduleWarm();
        } catch (_) {}
        return null;
      }
      let normalized = "";
      try {
        normalized = typeof navGroupsNormalizePath === "function"
          ? navGroupsNormalizePath(parentPath)
          : String(parentPath || "");
      } catch (_) {
        normalized = "";
      }
      if (!normalized) return Object.freeze([]);
      const tables = this.navGroupsTreeTables;
      const rings = tables && tables.rings;
      if (!rings || typeof rings.get !== "function") return Object.freeze([]);
      let key = "";
      try {
        key = typeof navGroupsTreeRingKey === "function"
          ? navGroupsTreeRingKey(kind, null, normalized)
          : "";
      } catch (_) {
        key = "";
      }
      if (!key) return Object.freeze([]);
      const ring = rings.get(key) || [];
      const rows = [];
      for (const member of ring) {
        try {
          if (!member || typeof member.path !== "string" || !member.path) continue;
          let label = "";
          try {
            label = typeof member.label === "string" && member.label
              ? member.label
              : (typeof navGroupsTreeStem === "function" ? navGroupsTreeStem(member.path) : member.path);
          } catch (_) {
            label = member.path;
          }
          rows.push(Object.freeze({ path: member.path, label: String(label) }));
        } catch (_) {}
      }
      return Object.freeze(rows);
    } catch (_) {
      return null;
    }
  }

  // Read every direct child of a path from the shared, warm tree snapshot.
  // Unlike navGroupsTreeChildrenOf this includes notes outside the walkable
  // species. Excluded paths never enter the child buckets. Synchronous,
  // never scans the vault on paint, never writes, never spawns.
  navGroupsTreeDirectChildrenOf(parentPath) {
    try {
      const fresh = typeof this.navGroupsTreeTablesFresh === "function"
        ? this.navGroupsTreeTablesFresh() === true
        : false;
      if (!fresh) {
        try { this.navGroupsTreeScheduleWarm?.(); } catch (_) {}
        return null;
      }
      let normalized = "";
      try {
        normalized = typeof navGroupsNormalizePath === "function"
          ? navGroupsNormalizePath(parentPath)
          : String(parentPath || "");
      } catch (_) {}
      if (!normalized) return Object.freeze([]);
      const tables = this.navGroupsTreeTables;
      const memo = tables && tables.directChildRows instanceof Map ? tables.directChildRows : null;
      if (memo && memo.has(normalized)) return memo.get(normalized);
      const buckets = tables?.children;
      const bucket = buckets && typeof buckets.get === "function" ? buckets.get(normalized) || [] : [];
      const rows = [];
      for (const node of bucket) {
        try {
          if (!node || typeof node.path !== "string" || !node.path || node.excluded === true) continue;
          let label = "";
          try { label = navGroupsTreeChildLabel(node.path, node.frontmatter); } catch (_) {}
          if (!label) label = typeof navGroupsTreeStem === "function" ? navGroupsTreeStem(node.path) : node.path;
          label = String(label);
          rows.push({ path: node.path, label, kind: typeof node.kind === "string" ? node.kind : null, folded: navGroupsTreeFolded(label) });
        } catch (_) {}
      }
      rows.sort((left, right) => {
        if (left.folded < right.folded) return -1;
        if (left.folded > right.folded) return 1;
        return left.path < right.path ? -1 : left.path > right.path ? 1 : 0;
      });
      const frozen = Object.freeze(rows.map((row) => Object.freeze({ path: row.path, label: row.label, kind: row.kind })));
      if (memo) memo.set(normalized, frozen);
      return frozen;
    } catch (_) {
      return null;
    }
  }

  navGroupsTreeTablesFresh() {
    try {
      const tables = this.navGroupsTreeTables;
      return Boolean(tables) && tables.builtGeneration === this.navGroupsTreeGeneration;
    } catch (_) {
      return false;
    }
  }

  // Single-file paint-path answer when the index is cold or stale: kind
  // and lane come from this note's own cache, nothing is built, and a
  // non-member falls through to calendar (null).
  navGroupsTreeIndexingAnswer(request) {
    try {
      const path = navGroupsNormalizePath(request && request.path);
      if (!path) return null;
      let file = null;
      try {
        const vault = this.app && this.app.vault;
        if (vault && typeof vault.getAbstractFileByPath === "function") {
          file = vault.getAbstractFileByPath(path);
        }
      } catch (_) {
        file = null;
      }
      if (!file) return null;
      const cache = this.navGroupsTreeFileCache(file);
      const frontmatter = cache && cache.frontmatter && typeof cache.frontmatter === "object"
        ? cache.frontmatter
        : {};
      const kind = navGroupsTreeSpeciesFast(path, frontmatter, this.navGroupsTreeTodayText());
      if (!navGroupsTreeIsKind(kind)) return null;
      return navGroupsOk({
        route: "tree",
        kind,
        lane: kind === "project" ? navGroupsTreeLaneFromCache(cache) : null,
        step: null,
        stepNone: null,
        group: null,
        prevGroup: null,
        nextGroup: null,
        none: NAV_GROUPS_TREE_INDEXING,
      });
    } catch (_) {
      return null;
    }
  }

  navGroupsTreeResolve(request) {
    try {
      if (!request || typeof request.path !== "string" || !request.path.trim()) return null;
      if (typeof this.navGroupsTreeGeneration !== "number") this.navGroupsTreeGeneration = 0;
      if (this.navGroupsTreeTablesFresh()) {
        return navGroupsTreeAnswerFor(this.navGroupsTreeTables, request.path);
      }
      if (request.lazy === true) {
        try {
          if (typeof this.navGroupsTreeScheduleWarm === "function") this.navGroupsTreeScheduleWarm();
        } catch (_) {}
        return this.navGroupsTreeIndexingAnswer(request);
      }
      const tables = this.navGroupsTreeEnsureBuilt();
      return navGroupsTreeAnswerFor(tables, request.path);
    } catch (_) {
      return null;
    }
  }

  navGroupsTreeScheduleWarm() {
    try {
      if (this.navGroupsTreeWarmScheduled === true) return;
      this.navGroupsTreeWarmScheduled = true;
      const run = () => {
        this.navGroupsTreeWarmScheduled = false;
        try {
          if (!this.navGroupsTreeTablesFresh()) this.navGroupsTreeEnsureBuilt();
        } catch (_) {}
      };
      // Headless acceptance (xvfb) can throttle idle callbacks and rAF while
      // the window sits occluded. Always arm a timer backup so a vault
      // create/delete that bumps the generation still rebuilds promptly even
      // when the preferred scheduler never fires.
      try {
        const backup = setTimeout(run, 800);
        if (backup && typeof backup.unref === "function") {
          try { backup.unref(); } catch (_) {}
        }
      } catch (_) {}
      if (typeof requestIdleCallback === "function") {
        try {
          requestIdleCallback(run, { timeout: 2000 });
          return;
        } catch (_) {}
      }
      if (typeof requestAnimationFrame === "function") {
        try {
          requestAnimationFrame(run);
          return;
        } catch (_) {}
      }
      try {
        const timer = setTimeout(run, 1500);
        if (timer && typeof timer.unref === "function") timer.unref();
      } catch (_) {
        this.navGroupsTreeWarmScheduled = false;
      }
    } catch (_) {}
  }

  navGroupsTreeNodeSignature(node) {
    try {
      if (!node) return "";
      return [node.kind || "", node.lane || "", node.parentStatus || "", node.parentPath || "", node.label || ""].join("|");
    } catch (_) {
      return "";
    }
  }

  // Metadata changed: recompute this file's entry. Bump (and rebuild the
  // derived maps) only when kind, lane, parent, or label changed; an
  // irrelevant change leaves the generation alone.
  navGroupsTreeHandleChanged(file, cache) {
    try {
      const path = file && typeof file.path === "string" ? file.path : "";
      if (!path) return;
      const normalized = navGroupsNormalizePath(path);
      if (!normalized) return;
      let tables = this.navGroupsTreeTables;
      if (!tables) {
        this.navGroupsTreeBumpGeneration();
        return;
      }
      const today = this.navGroupsTreeTodayText();
      let fileCache = null;
      try {
        fileCache = cache != null ? cache : this.navGroupsTreeFileCache(file);
      } catch (_) {
        fileCache = null;
      }
      const next = navGroupsTreeNodeFor(normalized, fileCache, today);
      if (!next) return;
      const previous = tables.nodes.get(next.path);
      const previousSignature = previous ? this.navGroupsTreeNodeSignature(previous) : null;
      tables.nodes.set(next.path, next);
      navGroupsTreeResolveParents(
        tables.nodes,
        (target, fromPath) => this.navGroupsTreeResolveLink(target, fromPath),
        null,
      );
      const settled = tables.nodes.get(next.path);
      if (!settled) return;
      if (previousSignature !== null
        && this.navGroupsTreeNodeSignature(settled) === previousSignature) return;
      if (previousSignature === null && !navGroupsTreeIsKind(settled.kind)) return;
      tables.rings = navGroupsTreeBuildRings(tables.nodes);
      tables.children = navGroupsTreeBuildDirectChildren(tables.nodes);
      tables.tours = navGroupsTreeBuildTours(tables.nodes, tables.rings);
      try { if (tables.directChildRows instanceof Map) tables.directChildRows.clear(); } catch (_) {}
      this.navGroupsTreeBumpGeneration();
      tables.builtGeneration = this.navGroupsTreeGeneration;
      try {
        if (typeof this.navGroupsTreeNotifyBuilt === "function") this.navGroupsTreeNotifyBuilt();
      } catch (_) {}
    } catch (_) {}
  }
}
