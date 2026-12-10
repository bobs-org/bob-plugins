// Record Link index runtime: album membership, edge projection, content-aware
// invalidation, and per-plugin subscriptions. Split from 242ib so each
// hand-edited fragment stays at or below 1000 lines.
function recordLinkIndexChoiceEmoji(albumFrontmatter, fieldKey, value) {
  try {
    const fields = Array.isArray(albumFrontmatter?.fields)
      ? albumFrontmatter.fields
      : Array.isArray(albumFrontmatter?.schema?.fields) ? albumFrontmatter.schema.fields : [];
    const field = fields.find((candidate) => candidate && candidate.key === fieldKey);
    const choices = Array.isArray(field?.choices) ? field.choices : [];
    const choice = choices.find((candidate) => candidate && String(candidate.value) === String(value));
    return typeof choice?.emoji === "string" ? choice.emoji.trim() : "";
  } catch (_) {
    return "";
  }
}
function recordLinkIndexStatusEmoji(record, albumFrontmatter) {
  try {
    const value = record?.frontmatter?.status;
    if (value === undefined || value === null || typeof value === "object") return "";
    return recordLinkIndexChoiceEmoji(albumFrontmatter, "status", String(value).trim());
  } catch (_) {
    return "";
  }
}
function recordLinkIndexMemberDescriptor(file, cache, identity, albumFrontmatter) {
  const frontmatter = recordLinkIndexFrontmatter(cache);
  const path = recordLinkIndexPath(file?.path || identity?.path);
  return {
    path,
    stem: recordLinkIndexStem(path),
    title: String(identity?.title || recordLinkIndexStem(path)),
    albumPath: String(identity?.albumPath || ""),
    frontmatter,
    group: { key: "", label: "" },
    statusEmoji: recordLinkIndexStatusEmoji({ frontmatter }, albumFrontmatter),
  };
}
function recordLinkIndexResolveMention(mention, source, albumPath, metadataCache, vault, resolvedLinks, unresolvedLinks, members) {
  const destination = recordLinkIndexResolvedPath(mention.target, source, metadataCache, vault, resolvedLinks, unresolvedLinks);
  if (destination && members.has(destination) && destination !== source) return { path: destination, broken: false };
  if (destination) return null;
  const brokenPath = recordLinkIndexExplicitBrokenPath(mention.target, albumPath);
  if (!brokenPath || members.has(brokenPath) || brokenPath === source) return null;
  return { path: brokenPath, broken: true };
}
function recordLinkIndexMentionPosition(mention) {
  const position = mention?.position || {};
  const cloned = { line: Number(position.line), ch: Number(position.ch) };
  if (mention?.date) cloned.date = mention.date;
  if (mention?.frontmatter === true) cloned.frontmatter = true;
  return cloned;
}
function recordLinkIndexNewestMentionDate(positions) {
  let newest = null;
  try {
    for (const position of Array.isArray(positions) ? positions : []) {
      const date = position && position.date;
      if (date && (!newest || date > newest)) newest = date;
    }
  } catch (_) {}
  return newest;
}
function recordLinkIndexSourceEdges(source, cache, albumPath, metadataCache, vault, resolvedLinks, unresolvedLinks, members, sourceText = "") {
  const edges = new Map();
  const mentions = recordLinkIndexCollectMentions(source, cache, albumPath, sourceText);
  for (const mention of mentions) {
    const resolved = recordLinkIndexResolveMention(
      mention, source, albumPath, metadataCache, vault, resolvedLinks, unresolvedLinks, members,
    );
    if (!resolved) continue;
    const key = resolved.path;
    const edge = edges.get(key) || { path: key, broken: resolved.broken, visible: [], hidden: [] };
    (mention.hidden ? edge.hidden : edge.visible).push(recordLinkIndexMentionPosition(mention));
    edges.set(key, edge);
  }
  return edges;
}
function recordLinkIndexProject(state) {
  const members = state.members;
  const edgesBySource = state.edgesBySource;
  const order = state.order;
  const orderedMembers = new Map(order.map((member) => [member.path, member]));
  const outgoing = new Map();
  const incoming = new Map();
  const broken = new Map();
  const makeRow = (table, ownerPath, otherPath, rowPath) => {
    let rows = table.get(ownerPath);
    if (!rows) {
      rows = new Map();
      table.set(ownerPath, rows);
    }
    let row = rows.get(otherPath);
    if (row) return row;
    const member = orderedMembers.get(rowPath) || members.get(rowPath);
    row = {
      path: rowPath,
      title: member?.title || recordLinkIndexStem(rowPath),
      statusEmoji: member?.statusEmoji || "",
      group: member?.group || { key: "", label: "" },
      mutual: false,
      visibleCount: 0,
      hiddenCount: 0,
      newestDate: null,
      positions: [],
      hiddenPositions: [],
    };
    rows.set(otherPath, row);
    return row;
  };
  const addEdge = (row, edge) => {
    row.visibleCount += edge.visible.length;
    row.hiddenCount += edge.hidden.length;
    row.positions.push(...edge.visible);
    row.hiddenPositions.push(...edge.hidden);
    row.newestDate = recordLinkIndexNewestMentionDate(row.positions, row.hiddenPositions);
  };
  for (const [source, targets] of edgesBySource) {
    for (const edge of targets.values()) {
      if (edge.broken) {
        const row = makeRow(broken, source, edge.path, edge.path);
        row.statusEmoji = "⚠️";
        addEdge(row, edge);
        continue;
      }
      if (!members.has(edge.path)) continue;
      const outRow = makeRow(outgoing, source, edge.path, edge.path);
      addEdge(outRow, edge);
      outRow.mutual = outRow.mutual || Boolean(edgesBySource.get(edge.path)?.has(source));
      const inRow = makeRow(incoming, edge.path, source, source);
      addEdge(inRow, edge);
      inRow.mutual = inRow.mutual || Boolean(edgesBySource.get(edge.path)?.has(source));
    }
  }
  const rank = new Map(order.map((member, index) => [member.path, index]));
  const sortRows = (rows) => [...rows.values()].sort((left, right) => {
    const leftRank = rank.has(left.path) ? rank.get(left.path) : Number.MAX_SAFE_INTEGER;
    const rightRank = rank.has(right.path) ? rank.get(right.path) : Number.MAX_SAFE_INTEGER;
    return leftRank - rightRank || left.title.localeCompare(right.title) || left.path.localeCompare(right.path);
  }).map(recordLinkIndexRowClone);
  const projected = new Map();
  for (const member of members.values()) {
    const ownOut = sortRows(outgoing.get(member.path) || new Map());
    const ownIn = sortRows(incoming.get(member.path) || new Map());
    const ownBroken = sortRows(broken.get(member.path) || new Map());
    const hostMember = orderedMembers.get(member.path);
    const hostGroup = hostMember && hostMember.group
      ? { key: String(hostMember.group.key == null ? "" : hostMember.group.key), label: String(hostMember.group.label || "") }
      : { key: "", label: "" };
    projected.set(member.path, {
      state: "warm",
      out: ownOut,
      in: ownIn,
      broken: ownBroken,
      hiddenCount: [...ownOut, ...ownIn, ...ownBroken].reduce((sum, row) => sum + row.hiddenCount, 0),
      hostGroup,
    });
  }
  state.projected = projected;
  state.generation += 1;
  for (const [path, result] of projected) recordLinkIndexRemember(path, result);
}
function recordLinkIndexPin(path, result) {
  try {
    const key = recordLinkIndexPath(path);
    if (!key || !result) return;
    recordLinkIndexPinnedSnapshots.set(key, recordLinkIndexResultClone(result, "warm"));
  } catch (_) {}
}
function recordLinkIndexRemember(path, result) {
  try {
    const key = recordLinkIndexPath(path);
    if (!key) return;
    const cloned = recordLinkIndexResultClone(result, "warm");
    if (recordLinkIndexPinnedSnapshots.has(key) || (recordLinkIndexPinCounts.get(key) || 0) > 0) {
      recordLinkIndexPinnedSnapshots.set(key, cloned);
    }
    recordLinkIndexWarmSnapshots.delete(key);
    recordLinkIndexWarmSnapshots.set(key, cloned);
    while (recordLinkIndexWarmSnapshots.size > RECORD_LINK_INDEX_WARM_LIMIT) {
      recordLinkIndexWarmSnapshots.delete(recordLinkIndexWarmSnapshots.keys().next().value);
    }
  } catch (_) {}
}
function recordLinkIndexReadWarm(path) {
  try {
    const key = recordLinkIndexPath(path);
    const pinned = recordLinkIndexPinnedSnapshots.get(key);
    if (pinned) return recordLinkIndexResultClone(pinned, "cold");
    const result = recordLinkIndexWarmSnapshots.get(key);
    if (!result) return null;
    recordLinkIndexWarmSnapshots.delete(key);
    recordLinkIndexWarmSnapshots.set(key, result);
    return recordLinkIndexResultClone(result, "cold");
  } catch (_) {
    return null;
  }
}
function recordLinkIndexIsSameMembership(left, right) {
  if (!(left instanceof Map) || !(right instanceof Map) || left.size !== right.size) return false;
  for (const path of left.keys()) if (!right.has(path)) return false;
  return true;
}
function recordLinkIndexOrderMembers(members, albumFrontmatter) {
  const rows = [...members.values()];
  try {
    if (typeof recordWalkOrder === "function") {
      return recordWalkOrder(rows, albumFrontmatter).map((record) => ({
        ...members.get(recordLinkIndexPath(record.path)),
        group: record?.group
          ? { key: record.group.value == null ? "" : String(record.group.value), label: String(record.group.label || "") }
          : { key: "", label: "" },
      }));
    }
  } catch (_) {}
  return rows.sort((left, right) => left.title.localeCompare(right.title) || left.path.localeCompare(right.path));
}
function recordLinkIndexCreate(options = {}) {
  const app = options.app || options.plugin?.app || null;
  const vault = options.vault || app?.vault || null;
  const metadataCache = options.metadataCache || app?.metadataCache || null;
  const plugin = options.plugin || null;
  const states = new Map();
  const listeners = new Map();
  const pendingSources = new Set();
  const sourceTexts = new Map();
  const ownedEvents = [];
  let disposed = false;
  const rememberEvent = (emitter, event, callback) => {
    try {
      if (!emitter || typeof emitter.on !== "function") return;
      const safeCallback = (...args) => {
        try { callback(...args); } catch (_) {}
      };
      const ref = emitter.on(event, safeCallback);
      if (!ref) return;
      ownedEvents.push({ emitter, ref });
      if (plugin && typeof plugin.registerEvent === "function") {
        try { plugin.registerEvent(ref); } catch (_) {}
      }
    } catch (_) {}
  };
  const getCache = (pathOrFile) => recordLinkIndexCache(metadataCache, vault, pathOrFile);
  const queueSource = (pathOrFile) => {
    const path = recordLinkIndexPath(pathOrFile);
    if (path) pendingSources.add(path);
  };
  const scanMembers = (albumPath) => {
    const members = new Map();
    const folder = recordLinkIndexAlbumFolder(albumPath);
    try {
      const files = typeof vault?.getMarkdownFiles === "function" ? vault.getMarkdownFiles() : null;
      if (!Array.isArray(files)) return { members, ready: false };
      let ready = true;
      for (const file of files) {
        const path = recordLinkIndexPath(file?.path);
        if (!recordLinkIndexIsMarkdown(path) || recordLinkIndexDir(path) !== folder) continue;
        const cache = getCache(file);
        if (!cache) {
          ready = false;
          continue;
        }
        const identity = recordLinkIndexIdentity(file, metadataCache, vault);
        if (identity?.albumPath !== albumPath) continue;
        const member = recordLinkIndexMemberDescriptor(file, cache, identity, null);
        members.set(path, member);
      }
      return { members, ready };
    } catch (_) {
      return { members, ready: false };
    }
  };
  const albumFrontmatterFor = (albumPath) => {
    const file = recordLinkIndexFile(vault, albumPath);
    const cache = file && getCache(file);
    if (!file || !cache) return { file, cache, frontmatter: null };
    const frontmatter = recordLinkIndexFrontmatter(cache);
    if (typeof recordSheetParentIsAlbum === "function"
      && !recordSheetParentIsAlbum(albumPath, metadataCache, vault)) {
      return { file, cache, frontmatter: null };
    }
    return { file, cache, frontmatter };
  };
  const snapshotListeners = (albumPath) => {
    const previous = new Map();
    try {
      for (const recordPath of listeners.keys()) {
        if (recordLinkIndexAlbumForRecord(recordPath) !== albumPath) continue;
        previous.set(recordPath, recordLinkIndexResultSignature(read(recordPath)));
      }
    } catch (_) {}
    return previous;
  };
  const notify = (albumPath, previous = null) => {
    for (const [recordPath, subscribers] of listeners) {
      const state = states.get(albumPath);
      if (!state || recordLinkIndexAlbumForRecord(recordPath) !== albumPath) continue;
      let snapshot;
      try { snapshot = read(recordPath); } catch (_) { continue; }
      if (previous) {
        const before = previous.get(recordPath);
        if (before && before === recordLinkIndexResultSignature(snapshot)) continue;
      }
      for (const callback of [...subscribers]) {
        try { callback(snapshot); } catch (_) {}
      }
    }
  };
  const refreshAlbum = (albumPath, { refreshAllEdges = false } = {}) => {
    if (disposed) return null;
    const normalized = recordLinkIndexNormalizeAlbumPath(albumPath);
    if (!normalized || !vault || !metadataCache) return null;
    const previous = snapshotListeners(normalized);
    const prior = states.get(normalized) || {
      albumPath: normalized, status: "cold", members: new Map(), edgesBySource: new Map(),
      order: [], projected: new Map(), generation: 0, albumFrontmatter: null,
    };
    const album = albumFrontmatterFor(normalized);
    if (!album.file) {
      prior.status = "unavailable";
      states.set(normalized, prior);
      notify(normalized, previous);
      return prior;
    }
    if (!album.cache || !album.frontmatter) {
      prior.status = "cold";
      states.set(normalized, prior);
      notify(normalized, previous);
      return prior;
    }
    const scanned = scanMembers(normalized);
    if (!scanned.ready) {
      prior.status = "cold";
      states.set(normalized, prior);
      notify(normalized, previous);
      return prior;
    }
    const membershipChanged = !recordLinkIndexIsSameMembership(prior.members, scanned.members);
    const members = scanned.members;
    for (const member of members.values()) {
      member.statusEmoji = recordLinkIndexStatusEmoji(member, album.frontmatter);
    }
    const mustRebuildEdges = membershipChanged || prior.status !== "warm" || refreshAllEdges;
    prior.members = members;
    prior.albumFrontmatter = album.frontmatter;
    prior.order = recordLinkIndexOrderMembers(members, album.frontmatter);
    if (mustRebuildEdges) {
      const nextEdges = new Map();
      const resolvedLinks = metadataCache.resolvedLinks || {};
      for (const path of members.keys()) {
        const cache = getCache(path);
        if (!cache) {
          prior.status = "cold";
          states.set(normalized, prior);
          notify(normalized, previous);
          return prior;
        }
        nextEdges.set(path, recordLinkIndexSourceEdges(
          path, cache, normalized, metadataCache, vault, resolvedLinks, metadataCache.unresolvedLinks || {}, members,
          sourceTexts.get(path) || "",
        ));
      }
      prior.edgesBySource = nextEdges;
    }
    prior.status = "warm";
    states.set(normalized, prior);
    recordLinkIndexProject(prior);
    notify(normalized, previous);
    return prior;
  };
  const updateSource = (pathOrFile, sourceText = null) => {
    const path = recordLinkIndexPath(pathOrFile);
    if (!path) return;
    if (typeof sourceText === "string") sourceTexts.set(path, sourceText);
    pendingSources.delete(path);
    const identity = recordLinkIndexIdentity(pathOrFile, metadataCache, vault);
    const currentAlbum = identity?.albumPath || "";
    const affected = new Set();
    for (const [albumPath, state] of states) {
      if (state.members.has(path) || path === albumPath || recordLinkIndexDir(path) === recordLinkIndexAlbumFolder(albumPath)) {
        affected.add(albumPath);
      }
    }
    if (currentAlbum) affected.add(currentAlbum);
    for (const albumPath of affected) {
      const previous = snapshotListeners(albumPath);
      let state = states.get(albumPath);
      if (!state) state = refreshAlbum(albumPath);
      if (!state) continue;
      if (path === albumPath) {
        refreshAlbum(albumPath);
        continue;
      }
      const wasMember = state.members.has(path);
      const isMember = Boolean(identity && identity.albumPath === albumPath);
      if (wasMember !== isMember) {
        refreshAlbum(albumPath, { refreshAllEdges: true });
        continue;
      }
      if (isMember && state.status !== "warm") {
        refreshAlbum(albumPath, { refreshAllEdges: true });
        continue;
      }
      if (!isMember) {
        if (!isMember && currentAlbum && currentAlbum !== albumPath) refreshAlbum(currentAlbum, { refreshAllEdges: true });
        continue;
      }
      const file = recordLinkIndexFile(vault, pathOrFile);
      const cache = file && getCache(file);
      if (!file || !cache) {
        state.status = "cold";
        notify(albumPath, previous);
        continue;
      }
      const member = recordLinkIndexMemberDescriptor(file, cache, identity, state.albumFrontmatter);
      member.statusEmoji = recordLinkIndexStatusEmoji(member, state.albumFrontmatter);
      state.members.set(path, member);
      state.order = recordLinkIndexOrderMembers(state.members, state.albumFrontmatter);
      state.edgesBySource.set(path, recordLinkIndexSourceEdges(
        path, cache, albumPath, metadataCache, vault, metadataCache.resolvedLinks || {}, metadataCache.unresolvedLinks || {}, state.members,
        sourceTexts.get(path) || "",
      ));
      recordLinkIndexProject(state);
      notify(albumPath, previous);
    }
  };
  const refreshResolved = (file) => {
    const path = recordLinkIndexPath(file);
    if (path) {
      updateSource(file);
      return;
    }
    const queued = [...pendingSources];
    pendingSources.clear();
    if (!queued.length) return;
    for (const item of queued) {
      updateSource(item);
      membershipChanged(item);
    }
  };
  const membershipChanged = (path) => {
    const normalized = recordLinkIndexPath(path);
    if (!normalized) return;
    pendingSources.delete(normalized);
    const folders = new Set();
    for (const [albumPath, state] of states) {
      if (normalized === albumPath || recordLinkIndexDir(normalized) === recordLinkIndexAlbumFolder(albumPath)
        || state.members.has(normalized)) folders.add(albumPath);
    }
    const identity = recordLinkIndexIdentity(normalized, metadataCache, vault);
    if (identity?.albumPath) folders.add(identity.albumPath);
    for (const albumPath of folders) {
      const state = states.get(albumPath);
      if (!state) {
        refreshAlbum(albumPath, { refreshAllEdges: true });
        continue;
      }
      const previous = snapshotListeners(albumPath);
      const scan = scanMembers(albumPath);
      if (!scan.ready) {
        state.status = "cold";
        notify(albumPath, previous);
      } else if (!recordLinkIndexIsSameMembership(state.members, scan.members)) {
        refreshAlbum(albumPath, { refreshAllEdges: true });
      } else if (normalized === albumPath) {
        refreshAlbum(albumPath);
      }
    }
  };
  const read = (recordPath) => {
    try {
      const path = recordLinkIndexPath(recordPath);
      if (!path || disposed || !vault || !metadataCache) return recordLinkIndexEmpty("unavailable");
      let albumPath = "";
      for (const [candidate, state] of states) {
        if (state.members.has(path)) {
          albumPath = candidate;
          break;
        }
      }
      const identity = albumPath ? null : recordLinkIndexIdentity(path, metadataCache, vault);
      albumPath = albumPath || identity?.albumPath || recordLinkIndexAlbumForRecord(path);
      if (!albumPath) return recordLinkIndexEmpty("unavailable");
      let state = states.get(albumPath);
      if (!state) state = refreshAlbum(albumPath);
      if (!state) return recordLinkIndexEmpty("unavailable");
      if (state.status === "warm") {
        const result = state.projected.get(path);
        if (!result) return recordLinkIndexEmpty("unavailable");
        recordLinkIndexRemember(path, result);
        return recordLinkIndexResultClone(result, "warm");
      }
      if (state.status === "unavailable") return recordLinkIndexEmpty("unavailable");
      return recordLinkIndexReadWarm(path) || recordLinkIndexEmpty(state.status === "unavailable" ? "unavailable" : "cold");
    } catch (_) {
      return recordLinkIndexEmpty("unavailable");
    }
  };
  const subscribe = (recordPath, callback) => {
    try {
      const path = recordLinkIndexPath(recordPath);
      if (!path || typeof callback !== "function" || disposed) return () => false;
      const albumPath = recordLinkIndexAlbumForRecord(path);
      if (!albumPath) return () => false;
      if (!states.has(albumPath)) refreshAlbum(albumPath);
      let subscribers = listeners.get(path);
      if (!subscribers) {
        subscribers = new Set();
        listeners.set(path, subscribers);
      }
      subscribers.add(callback);
      recordLinkIndexPinCounts.set(path, (recordLinkIndexPinCounts.get(path) || 0) + 1);
      try {
        const snapshot = read(path);
        if (snapshot && snapshot.state === "warm") recordLinkIndexPin(path, snapshot);
      } catch (_) {}
      let active = true;
      return () => {
        if (!active) return false;
        active = false;
        subscribers.delete(callback);
        if (!subscribers.size) listeners.delete(path);
        const next = (recordLinkIndexPinCounts.get(path) || 1) - 1;
        if (next <= 0) {
          recordLinkIndexPinCounts.delete(path);
          recordLinkIndexPinnedSnapshots.delete(path);
        } else recordLinkIndexPinCounts.set(path, next);
        return true;
      };
    } catch (_) {
      return () => false;
    }
  };
  const dispose = () => {
    if (disposed) return false;
    disposed = true;
    for (const { emitter, ref } of ownedEvents) {
      try { emitter.offref?.(ref); } catch (_) {}
    }
    ownedEvents.length = 0;
    states.clear();
    listeners.clear();
    pendingSources.clear();
    return true;
  };
  const controller = {
    read,
    subscribe,
    cacheSourceText: (path, sourceText) => {
      if (typeof sourceText !== "string") return false;
      updateSource(path, sourceText);
      return true;
    },
    dispose,
    refresh: (...args) => {
      try { return refreshResolved(...args); } catch (_) { return null; }
    },
    states,
  };
  if (!vault || !metadataCache || typeof metadataCache.getFileCache !== "function"
    || typeof vault.getMarkdownFiles !== "function") return controller;
  rememberEvent(metadataCache, "changed", (file, data) => {
    queueSource(file);
    updateSource(file, data);
  });
  rememberEvent(metadataCache, "resolved", (file) => refreshResolved(file));
  rememberEvent(metadataCache, "deleted", (file) => {
    queueSource(file?.path || file);
    membershipChanged(file?.path || file);
  });
  rememberEvent(vault, "create", (file) => membershipChanged(file?.path || file));
  rememberEvent(vault, "delete", (file) => membershipChanged(file?.path || file));
  rememberEvent(vault, "rename", (file, oldPath) => {
    queueSource(oldPath);
    queueSource(file?.path);
    membershipChanged(oldPath || "");
    membershipChanged(file?.path || "");
  });
  return controller;
}
function recordLinkIndexForPlugin(plugin) {
  try {
    if (!plugin || typeof plugin !== "object") return null;
    let controller = recordLinkIndexPluginControllers.get(plugin);
    if (controller) return controller;
    controller = recordLinkIndexCreate({ plugin });
    recordLinkIndexPluginControllers.set(plugin, controller);
    return controller;
  } catch (_) {
    return null;
  }
}
function recordLinkIndexRead(index, recordPath) {
  try {
    return index && typeof index.read === "function"
      ? index.read(recordPath)
      : recordLinkIndexEmpty("unavailable");
  } catch (_) {
    return recordLinkIndexEmpty("unavailable");
  }
}
function recordLinkIndexSubscribe(index, recordPath, callback) {
  try {
    return index && typeof index.subscribe === "function"
      ? index.subscribe(recordPath, callback)
      : () => false;
  } catch (_) {
    return () => false;
  }
}
function recordLinkIndexReleasePlugin(plugin) {
  try {
    if (!plugin || typeof plugin !== "object") return false;
    const controller = recordLinkIndexPluginControllers.get(plugin);
    recordLinkIndexPluginControllers.delete(plugin);
    return controller ? controller.dispose() : false;
  } catch (_) {
    return false;
  }
}

function recordLinkIndexResetForTests() {
  recordLinkIndexWarmSnapshots.clear();
  recordLinkIndexPinnedSnapshots.clear();
  recordLinkIndexPinCounts.clear();
  recordLinkIndexPluginControllers.clear?.();
}
