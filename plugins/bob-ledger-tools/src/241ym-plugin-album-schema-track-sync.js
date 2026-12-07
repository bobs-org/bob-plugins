// Track projection follow-through for the album Schema Card. The schema
// writer remains the only writer of album data; this asks the existing
// single-flight album sync to refresh stored Track pages after a consequence.
function albumSchemaTrackPathKey(path) {
  try {
    const text = String(path || "").trim();
    if (!text) return "";
    return typeof albumHeaderPath === "function" ? albumHeaderPath(text) : text.replace(/\\/g, "/");
  } catch (_) {
    return "";
  }
}

function albumSchemaTrackConsequence(report) {
  try {
    const entries = Array.isArray(report?.tracks) ? report.tracks : [];
    if (!entries.length) return null;
    const moves = [];
    const rewrites = [];
    for (const entry of entries) {
      for (const move of Array.isArray(entry?.moves) ? entry.moves : []) {
        const from = albumSchemaTrackPathKey(move?.from);
        const to = albumSchemaTrackPathKey(move?.to);
        if (from && to && from !== to) moves.push({ from, to });
      }
      for (const path of Array.isArray(entry?.rewrites) ? entry.rewrites : []) {
        const key = albumSchemaTrackPathKey(path);
        if (key) rewrites.push(key);
      }
    }
    const uniqueMoves = [];
    const seenMoves = new Set();
    for (const move of moves) {
      const key = move.from + "\u0000" + move.to;
      if (seenMoves.has(key)) continue;
      seenMoves.add(key);
      uniqueMoves.push(move);
    }
    return {
      moves: uniqueMoves,
      rewrites: [...new Set(rewrites)],
    };
  } catch (_) {
    return null;
  }
}

function albumSchemaTrackSyncWrote(result) {
  const lists = [];
  if (result && result.report && Array.isArray(result.report.changed)) {
    lists.push(result.report.changed);
  }
  const refreshedReport = result && result.refreshed && result.refreshed.report;
  if (refreshedReport && Array.isArray(refreshedReport.changed)) {
    lists.push(refreshedReport.changed);
  }
  return lists.some((list) => list.length > 0);
}

function albumSchemaTrackSyncAssessment(result, albumPath, consequence = {}) {
  const failed = { kind: "failed", moved: 0, heldPaths: [], movedMoves: [] };
  const movesOf = () => Array.isArray(consequence.moves) ? consequence.moves : [];
  try {
    if (!result) return failed;
    const refreshed = result.refreshed;
    const report = (refreshed && refreshed.report) || result.report || null;
    const wrote = albumSchemaTrackSyncWrote(result);
    // A vault-wide damaged catalog (the eat fixture's broken.md, for example)
    // makes `albums sync` report ok:false even when this album's tracks were
    // written. Treat transport success or a nonempty changed list as a real
    // sync; fail only when this follow-through did not run.
    if (result.ok !== true && !wrote && (!report || refreshed?.unavailable === true)) {
      return failed;
    }
    if (!report) {
      if (result.ok === true || wrote) {
        return { kind: "refreshed", moved: movesOf().length, heldPaths: [], movedMoves: movesOf() };
      }
      return failed;
    }
    const entry = albumSchemaEntryReportAlbum(report, albumPath);
    const tracks = entry && entry.tracks;
    if (!tracks || typeof tracks !== "object") {
      if (result.ok === true || wrote) {
        return { kind: "refreshed", moved: movesOf().length, heldPaths: [], movedMoves: movesOf() };
      }
      return failed;
    }
    const orphans = new Set((Array.isArray(tracks.orphans) ? tracks.orphans : [])
      .map((item) => albumSchemaTrackPathKey(item && item.path)).filter(Boolean));
    const items = Array.isArray(tracks.items) ? tracks.items : [];
    const edited = new Set(items.filter((item) => item && item.state === "edited")
      .map((item) => albumSchemaTrackPathKey(item.path)).filter(Boolean));
    const moves = Array.isArray(consequence.moves) ? consequence.moves : [];
    const rewrites = Array.isArray(consequence.rewrites) ? consequence.rewrites : [];
    const heldPaths = [];
    const held = new Set();
    const affected = [
      ...moves.map((move) => albumSchemaTrackPathKey(move && move.from)),
      ...rewrites.map(albumSchemaTrackPathKey),
    ];
    for (const path of affected) {
      if (!path || held.has(path)) continue;
      if (orphans.has(path) || edited.has(path)) {
        held.add(path);
        heldPaths.push(path);
      }
    }
    const movedMoves = moves.filter((move) => move && !held.has(albumSchemaTrackPathKey(move.from)));
    return {
      kind: heldPaths.length ? "held" : "refreshed",
      moved: movedMoves.length,
      heldPaths,
      movedMoves,
    };
  } catch (_) {
    return failed;
  }
}

function albumSchemaTrackSyncStatusText(state) {
  if (state?.kind === "refreshing") return "Saved · refreshing tracks…";
  if (state?.kind === "failed") return "Saved · tracks could not refresh";
  if (state?.kind === "held") {
    const count = Array.isArray(state.heldPaths) ? state.heldPaths.length : 0;
    return "Saved · " + count + " track" + (count === 1 ? "" : "s") + " held — edited by hand";
  }
  if (state?.kind === "refreshed") {
    const count = Number.isInteger(state.moved) ? state.moved : 0;
    return "Saved · tracks refreshed · " + count + " page" + (count === 1 ? "" : "s") + " moved";
  }
  return "";
}

Object.assign(AlbumSchemaCardModal.prototype, {
  async schemaFollowTrackConsequences(report) {
    // Always run one post-apply sync so stored projections follow the outline
    // even when the update report listed no moves or rewrites.
    const consequence = albumSchemaTrackConsequence(report) || { moves: [], rewrites: [] };
    this.schemaTrackSyncState = { kind: "refreshing", ...consequence };
    try { this.paintSchemaCard("session"); } catch (_) {}
    const plugin = this.schemaPlugin;
    const albumPath = albumSchemaTrackPathKey(this.schemaSourcePath);
    try {
      // Coalesce the apply's trailing/debounced sync with this request and
      // keep the album note in own-echo suppression so its delayed metadata
      // event cannot mint a second albums-sync commit.
      if (albumPath && plugin && typeof plugin.albumUpdateOwnPathsStore === "function") {
        plugin.albumUpdateOwnPathsStore().add(albumPath);
      }
      if (plugin && typeof plugin.albumCancelPendingSync === "function") {
        plugin.albumCancelPendingSync();
      }
      await this.schemaRunTrackSync();
    } finally {
      if (plugin && typeof plugin.albumCancelPendingSync === "function") {
        plugin.albumCancelPendingSync();
      }
      const delay = typeof ALBUM_SYNC_DEBOUNCE_MS === "number" ? ALBUM_SYNC_DEBOUNCE_MS + 50 : 3050;
      if (albumPath && plugin && typeof plugin.albumSetTimeout === "function") {
        plugin.albumSetTimeout(() => {
          try { plugin.albumUpdateOwnPathsStore?.().delete(albumPath); } catch (_) {}
        }, delay);
      } else if (albumPath && plugin && typeof plugin.albumUpdateOwnPathsStore === "function") {
        plugin.albumUpdateOwnPathsStore().delete(albumPath);
      }
    }
    return true;
  },

  async schemaRunTrackSync() {
    const current = this.schemaTrackSyncState;
    if (!current || !this.schemaPlugin) return false;
    let result;
    try {
      result = typeof this.schemaPlugin.apiAlbumSync === "function"
        ? await this.schemaPlugin.apiAlbumSync({ automatic: true })
        : null;
    } catch (error) {
      result = { ok: false, error };
    }
    const assessment = albumSchemaTrackSyncAssessment(result, this.schemaSourcePath, current);
    this.schemaTrackSyncState = { ...current, ...assessment };
    if (assessment.kind !== "failed") {
      await this.schemaFollowMovedTrackPages(assessment.movedMoves);
    }
    this.schemaAnnounceTrackSyncOutcome();
    return assessment;
  },

  async schemaRetryTrackSync() {
    if (this.schemaTrackSyncState?.kind !== "failed") return false;
    this.schemaTrackSyncState = { ...this.schemaTrackSyncState, kind: "refreshing" };
    try { this.paintSchemaCard("session"); } catch (_) {}
    await this.schemaRunTrackSync();
    return true;
  },

  async schemaOpenHeldTrack() {
    const path = this.schemaTrackSyncState?.heldPaths?.[0];
    if (!path || !this.schemaPlugin) return false;
    try {
      if (typeof this.schemaPlugin.trackCardOpenPath === "function") {
        await this.schemaPlugin.trackCardOpenPath(path, this.schemaSourcePath);
        return true;
      }
      const workspace = this.schemaPlugin.app?.workspace;
      if (workspace && typeof workspace.openLinkText === "function") {
        await workspace.openLinkText(path, this.schemaSourcePath, false);
        return true;
      }
    } catch (_) {}
    return false;
  },

  async schemaFollowMovedTrackPages(moves) {
    try {
      const plugin = this.schemaPlugin;
      const workspace = plugin?.app?.workspace;
      const vault = plugin?.app?.vault;
      if (!workspace || typeof workspace.getLeavesOfType !== "function"
        || !vault || typeof vault.getAbstractFileByPath !== "function") return;
      const leaves = workspace.getLeavesOfType("markdown") || [];
      for (const move of Array.isArray(moves) ? moves : []) {
        const from = albumSchemaTrackPathKey(move?.from);
        const to = albumSchemaTrackPathKey(move?.to);
        if (!from || !to) continue;
        const target = vault.getAbstractFileByPath(to);
        if (!target) continue;
        for (const leaf of leaves) {
          const openPath = albumSchemaTrackPathKey(leaf?.view?.file?.path);
          if (openPath !== from || typeof leaf?.openFile !== "function") continue;
          try { await leaf.openFile(target); } catch (_) {}
        }
      }
    } catch (_) {}
  },

  schemaAnnounceTrackSyncOutcome() {
    const text = albumSchemaTrackSyncStatusText(this.schemaTrackSyncState);
    const plugin = this.schemaPlugin;
    const stillOpen = plugin?.albumSchemaCardModal === this && this.contentEl?.isConnected !== false;
    if (stillOpen) {
      try { this.paintSchemaCard("session"); } catch (_) {}
    } else if (text) {
      try { new Notice(text); } catch (_) {}
    }
  },
});

(function albumSchemaTrackSyncDispatch() {
  const prototype = AlbumSchemaCardModal.prototype;
  const prior = prototype.schemaAction;
  if (typeof prior !== "function" || prototype.__schemaTrackSyncDispatch) return;
  prototype.__schemaTrackSyncDispatch = true;
  prototype.schemaAction = function schemaActionTrackSync(action, ...rest) {
    if (action === "retry-track-sync") return this.schemaRetryTrackSync();
    if (action === "open-held-track") return this.schemaOpenHeldTrack();
    return prior.call(this, action, ...rest);
  };
})();
