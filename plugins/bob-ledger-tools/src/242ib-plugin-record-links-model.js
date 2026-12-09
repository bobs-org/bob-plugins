// Synchronous, read-only same-album Record Link index. It indexes only
// metadata-cache edges; source note bodies are read only by the pure snippet
// helper when a cabinet asks for one.
const RECORD_LINK_INDEX_WARM_LIMIT = 512;
const RECORD_LINK_INDEX_SNIPPET_LIMIT = 180;
const recordLinkIndexPluginControllers = new WeakMap();
const recordLinkIndexWarmSnapshots = new Map();
function recordLinkIndexPath(value) {
  const raw = typeof value === "string" ? value : value && typeof value.path === "string" ? value.path : "";
  return String(raw || "").trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
}
function recordLinkIndexStem(path) {
  return recordLinkIndexPath(path).split("/").pop().replace(/\.md$/i, "");
}
function recordLinkIndexDir(path) {
  const normalized = recordLinkIndexPath(path);
  const slash = normalized.lastIndexOf("/");
  return slash < 0 ? "" : normalized.slice(0, slash);
}
function recordLinkIndexAlbumFolder(path) {
  const stem = recordLinkIndexStem(path);
  const parent = recordLinkIndexDir(path);
  return parent ? parent + "/" + stem : stem;
}
function recordLinkIndexAlbumForRecord(path) {
  const normalized = recordLinkIndexPath(path);
  if (!normalized || !/\.md$/i.test(normalized)) return "";
  const folder = recordLinkIndexDir(normalized);
  return folder && !folder.includes("/") ? `${folder}.md` : "";
}
function recordLinkIndexFrontmatter(cache) {
  const value = cache && cache.frontmatter;
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function recordLinkIndexFile(vault, pathOrFile) {
  const path = recordLinkIndexPath(pathOrFile);
  if (!path) return null;
  try {
    if (pathOrFile && typeof pathOrFile === "object" && pathOrFile.path) return pathOrFile;
    return vault && typeof vault.getAbstractFileByPath === "function"
      ? vault.getAbstractFileByPath(path) || null
      : null;
  } catch (_) {
    return null;
  }
}
function recordLinkIndexCache(metadataCache, vault, pathOrFile) {
  try {
    const file = recordLinkIndexFile(vault, pathOrFile);
    return file && metadataCache && typeof metadataCache.getFileCache === "function"
      ? metadataCache.getFileCache(file) || null
      : null;
  } catch (_) {
    return null;
  }
}
function recordLinkIndexIdentity(pathOrFile, metadataCache, vault) {
  try {
    const path = recordLinkIndexPath(pathOrFile);
    const file = recordLinkIndexFile(vault, pathOrFile);
    const cache = file && recordLinkIndexCache(metadataCache, vault, file);
    if (!path || !cache || typeof recordSheetIdentityModel !== "function") return null;
    return recordSheetIdentityModel(path, {
      desktop: true,
      frontmatter: recordLinkIndexFrontmatter(cache),
      cache,
      metadataCache,
      vault,
    });
  } catch (_) {
    return null;
  }
}
function recordLinkIndexDateValue(frontmatter) {
  try {
    for (const key of ["date", "created", "modified", "updated"]) {
      const value = frontmatter && frontmatter[key];
      const match = typeof value === "string" ? /\b\d{4}-\d{2}-\d{2}\b/.exec(value) : null;
      if (match) {
        const timestamp = Date.parse(`${match[0]}T00:00:00Z`);
        if (Number.isFinite(timestamp)) return match[0];
      }
    }
  } catch (_) {}
  return null;
}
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
function recordLinkIndexPosition(item) {
  try {
    const start = item?.position?.start;
    if (!start || !Number.isInteger(start.line) || !Number.isInteger(start.col)) return null;
    return { line: start.line, ch: start.col };
  } catch (_) {
    return null;
  }
}
function recordLinkIndexLinkTarget(item) {
  try {
    let target = String(item?.link || "").trim();
    if (!target && typeof item?.original === "string") target = item.original.trim();
    if (target.startsWith("[[") && target.endsWith("]]")) target = target.slice(2, -2);
    target = target.split("|", 1)[0].trim();
    target = target.split("#", 1)[0].split("^", 1)[0].trim();
    return target.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\.md$/i, "");
  } catch (_) {
    return "";
  }
}
function recordLinkIndexExplicitBrokenPath(target, albumPath) {
  try {
    const stem = recordLinkIndexStem(albumPath);
    const folder = recordLinkIndexAlbumFolder(albumPath);
    const clean = recordLinkIndexLinkTarget({ link: target });
    const prefix = `${stem}/`;
    if (!stem || !clean.startsWith(prefix)) return "";
    const child = clean.slice(prefix.length);
    if (!child || child.includes("/") || child.toLowerCase() === "tracks") return "";
    return `${folder ? `${folder}/` : ""}${child}.md`;
  } catch (_) {
    return "";
  }
}
function recordLinkIndexUnresolvedHas(target, sourcePath, unresolvedLinks) {
  try {
    const row = unresolvedLinks && unresolvedLinks[sourcePath];
    if (!row || typeof row !== "object") return false;
    const clean = recordLinkIndexLinkTarget({ link: target });
    return Object.keys(row).some((key) => key === target || recordLinkIndexLinkTarget({ link: key }) === clean);
  } catch (_) {
    return false;
  }
}
function recordLinkIndexResolvedPath(target, sourcePath, metadataCache, vault, resolvedLinks, unresolvedLinks) {
  try {
    const raw = String(target || "").trim();
    if (!raw) return "";
    if (metadataCache && typeof metadataCache.getFirstLinkpathDest === "function") {
      try {
        const resolved = metadataCache.getFirstLinkpathDest(raw, sourcePath);
        if (resolved?.path) return recordLinkIndexPath(resolved.path);
      } catch (_) {}
      const normalized = recordLinkIndexLinkTarget({ link: raw });
      if (normalized) {
        try {
          const resolved = metadataCache.getFirstLinkpathDest(normalized, sourcePath);
          if (resolved?.path) return recordLinkIndexPath(resolved.path);
        } catch (_) {}
      }
    }
    const clean = recordLinkIndexLinkTarget({ link: raw });
    const candidates = resolvedLinks && resolvedLinks[sourcePath] && typeof resolvedLinks[sourcePath] === "object"
      ? Object.keys(resolvedLinks[sourcePath])
      : [];
    for (const candidate of candidates) {
      const path = recordLinkIndexPath(candidate);
      if (path.replace(/\.md$/i, "") === clean) return path;
    }
    if (recordLinkIndexUnresolvedHas(raw, sourcePath, unresolvedLinks)) return "";
    if (clean && vault && typeof vault.getAbstractFileByPath === "function") {
      for (const candidate of [clean, `${clean}.md`]) {
        try {
          const file = vault.getAbstractFileByPath(candidate);
          if (file?.path) return recordLinkIndexPath(file.path);
        } catch (_) {}
      }
    }
    return "";
  } catch (_) {
    return "";
  }
}
function recordLinkIndexWalkLineOriginal(item) {
  try {
    const original = String(item?.original || "");
    if (original.startsWith("[[") && original.endsWith("]]")) return original;
    const target = String(item?.link || "").trim();
    if (!target) return "";
    const label = typeof item?.displayText === "string" ? item.displayText : "";
    return `[[${target}${label ? `|${label}` : ""}]]`;
  } catch (_) {
    return "";
  }
}
// Obsidian supplies the walk line's link run and positions in its cache. The
// record walk parser recognizes its exact three-link (or singleton) shape;
// gaps and the first-column check ensure ordinary body references stay in.
function recordLinkIndexWalkLines(cache, albumStem) {
  const found = new Set();
  try {
    if (typeof recordWalkParseLinkRun !== "function" || typeof recordWalkIsWalkLine !== "function") return found;
    const sections = (Array.isArray(cache?.sections) ? cache.sections : [])
      .filter((section) => section && section.type !== "yaml"
        && Number.isInteger(section.position?.start?.line))
      .sort((left, right) => left.position.start.line - right.position.start.line);
    const firstBodyLine = sections.length ? sections[0].position.start.line : null;
    const byLine = new Map();
    for (const item of Array.isArray(cache?.links) ? cache.links : []) {
      const position = recordLinkIndexPosition(item);
      if (!position) continue;
      const end = item?.position?.end;
      if (!end || !Number.isInteger(end.col)) continue;
      const entries = byLine.get(position.line) || [];
      entries.push({ item, position, endCol: end.col });
      byLine.set(position.line, entries);
    }
    for (const [line, entries] of byLine) {
      if (firstBodyLine !== null && line !== firstBodyLine) continue;
      const section = sections.find((candidate) => {
        const start = candidate.position?.start?.line;
        const end = candidate.position?.end?.line;
        return Number.isInteger(start) && Number.isInteger(end) && start <= line && line <= end;
      });
      if (section?.type && section.type !== "paragraph") continue;
      entries.sort((a, b) => a.position.ch - b.position.ch);
      if (entries.length < 1 || entries.length > 3 || entries[0].position.ch !== 0) continue;
      let exactGaps = true;
      for (let index = 1; index < entries.length; index += 1) {
        if (entries[index].position.ch - entries[index - 1].endCol !== 3) exactGaps = false;
      }
      if (!exactGaps) continue;
      const text = entries.map((entry) => recordLinkIndexWalkLineOriginal(entry.item)).join(" · ");
      const parsed = recordWalkParseLinkRun(text, albumStem);
      if (recordWalkIsWalkLine(parsed)) found.add(line);
    }
  } catch (_) {}
  return found;
}
function recordLinkIndexParentIndex(item, items) {
  try {
    const parent = item?.parent;
    if (!Number.isInteger(parent) || parent < 0) return -1;
    if (parent < items.length) return parent;
    const byLine = items.findIndex((candidate) => candidate?.position?.start?.line === parent);
    return byLine;
  } catch (_) {
    return -1;
  }
}
function recordLinkIndexHiddenRanges(cache) {
  const ranges = [];
  try {
    const items = Array.isArray(cache?.listItems) ? cache.listItems : [];
    const tags = Array.isArray(cache?.tags) ? cache.tags : [];
    const tagsByLine = new Map();
    for (const entry of tags) {
      const position = recordLinkIndexPosition(entry);
      if (!position || typeof entry?.tag !== "string") continue;
      const values = tagsByLine.get(position.line) || new Set();
      values.add(entry.tag);
      tagsByLine.set(position.line, values);
    }
    const parentOf = items.map((item) => recordLinkIndexParentIndex(item, items));
    const startLine = (item) => item?.position?.start?.line;
    const endLine = (item) => item?.position?.end?.line;
    for (const [line, lineTags] of tagsByLine) {
      if (!lineTags.has("#hide")) continue;
      let root = items.findIndex((item) => startLine(item) === line);
      if (root < 0) {
        root = items.findIndex((item) => Number.isInteger(startLine(item))
          && Number.isInteger(endLine(item)) && startLine(item) <= line && line <= endLine(item));
      }
      if (root < 0 || String(items[root]?.task || "") !== "") continue;
      const subtree = new Set([root]);
      for (let index = 0; index < items.length; index += 1) {
        let parent = parentOf[index];
        let guard = 0;
        while (parent >= 0 && guard++ < items.length) {
          if (parent === root) {
            subtree.add(index);
            break;
          }
          parent = parentOf[parent];
        }
      }
      let first = startLine(items[root]);
      let last = endLine(items[root]);
      for (const index of subtree) {
        if (Number.isInteger(startLine(items[index]))) first = Math.min(first, startLine(items[index]));
        if (Number.isInteger(endLine(items[index]))) last = Math.max(last, endLine(items[index]));
      }
      if (!Number.isInteger(first) || !Number.isInteger(last)) continue;
      let taskMarker = false;
      for (let current = root; current >= 0; current = parentOf[current]) {
        if (tagsByLine.get(startLine(items[current]))?.has("#task")) taskMarker = true;
        if (current === parentOf[current]) break;
      }
      for (const index of subtree) {
        const from = startLine(items[index]);
        const to = endLine(items[index]);
        if (!Number.isInteger(from) || !Number.isInteger(to)) continue;
        for (let at = from; at <= to; at += 1) {
          if (tagsByLine.get(at)?.has("#task")) taskMarker = true;
        }
      }
      if (taskMarker || ranges.some((range) => range.start <= first && range.end >= last)) continue;
      ranges.push({ start: first, end: last });
    }
  } catch (_) {}
  return ranges;
}
function recordLinkIndexLineHidden(line, ranges) {
  return Array.isArray(ranges) && ranges.some((range) => range.start <= line && line <= range.end);
}
function recordLinkIndexCollectMentions(path, cache, albumPath) {
  const mentions = [];
  try {
    const albumStem = recordLinkIndexStem(albumPath);
    const walkLines = recordLinkIndexWalkLines(cache, albumStem);
    const hiddenRanges = recordLinkIndexHiddenRanges(cache);
    const seen = new Set();
    const sources = [
      { items: cache?.links, frontmatter: false },
      { items: cache?.embeds, frontmatter: false },
      { items: cache?.frontmatterLinks, frontmatter: true },
    ];
    for (const source of sources) {
      for (const item of Array.isArray(source.items) ? source.items : []) {
        const position = recordLinkIndexPosition(item);
        const target = String(item?.link || "").trim();
        if (!position || !target) continue;
        if (source.frontmatter && ["parent", "type"].includes(String(item?.key || "").toLowerCase())) continue;
        if (!source.frontmatter && walkLines.has(position.line)) continue;
        const key = `${position.line}:${position.ch}:${recordLinkIndexLinkTarget(item)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        mentions.push({
          target,
          position,
          hidden: recordLinkIndexLineHidden(position.line, hiddenRanges),
        });
      }
    }
  } catch (_) {}
  return mentions;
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
    date: recordLinkIndexDateValue(frontmatter),
  };
}
function recordLinkIndexRowClone(row) {
  return {
    path: row.path,
    title: row.title,
    statusEmoji: row.statusEmoji || "",
    group: row.group ? { key: row.group.key, label: row.group.label } : { key: "", label: "" },
    mutual: row.mutual === true,
    visibleCount: Number(row.visibleCount) || 0,
    hiddenCount: Number(row.hiddenCount) || 0,
    newestDate: row.newestDate || null,
    positions: (Array.isArray(row.positions) ? row.positions : []).map((position) => ({ line: position.line, ch: position.ch })),
    hiddenPositions: (Array.isArray(row.hiddenPositions) ? row.hiddenPositions : []).map((position) => ({ line: position.line, ch: position.ch })),
  };
}
function recordLinkIndexResultClone(result, stateOverride = null) {
  return {
    state: stateOverride || result?.state || "unavailable",
    out: (Array.isArray(result?.out) ? result.out : []).map(recordLinkIndexRowClone),
    in: (Array.isArray(result?.in) ? result.in : []).map(recordLinkIndexRowClone),
    broken: (Array.isArray(result?.broken) ? result.broken : []).map(recordLinkIndexRowClone),
    hiddenCount: Number(result?.hiddenCount) || 0,
  };
}
function recordLinkIndexEmpty(state) {
  return { state, out: [], in: [], broken: [], hiddenCount: 0 };
}
function recordLinkIndexNormalizeAlbumPath(value) {
  let path = recordLinkIndexPath(value);
  if (!path) return "";
  if (!/\.md$/i.test(path)) path += ".md";
  return path;
}
function recordLinkIndexIsMarkdown(path) {
  return /\.md$/i.test(recordLinkIndexPath(path));
}
function recordLinkIndexResolveMention(mention, source, albumPath, metadataCache, vault, resolvedLinks, unresolvedLinks, members) {
  const destination = recordLinkIndexResolvedPath(mention.target, source, metadataCache, vault, resolvedLinks, unresolvedLinks);
  if (destination && members.has(destination) && destination !== source) return { path: destination, broken: false };
  if (destination) return null;
  const brokenPath = recordLinkIndexExplicitBrokenPath(mention.target, albumPath);
  if (!brokenPath || members.has(brokenPath) || brokenPath === source) return null;
  return { path: brokenPath, broken: true };
}
function recordLinkIndexSourceEdges(source, cache, albumPath, metadataCache, vault, resolvedLinks, unresolvedLinks, members) {
  const edges = new Map();
  const mentions = recordLinkIndexCollectMentions(source, cache, albumPath);
  for (const mention of mentions) {
    const resolved = recordLinkIndexResolveMention(
      mention, source, albumPath, metadataCache, vault, resolvedLinks, unresolvedLinks, members,
    );
    if (!resolved) continue;
    const key = resolved.path;
    const edge = edges.get(key) || { path: key, broken: resolved.broken, visible: [], hidden: [] };
    (mention.hidden ? edge.hidden : edge.visible).push(mention.position);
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
  const projected = new Map();
  for (const [source, targets] of edgesBySource) {
    for (const edge of targets.values()) {
      if (edge.broken) {
        const row = makeRow(broken, source, edge.path, edge.path);
        row.statusEmoji = "⚠️";
        row.visibleCount += edge.visible.length;
        row.hiddenCount += edge.hidden.length;
        row.positions.push(...edge.visible);
        row.hiddenPositions.push(...edge.hidden);
        const sourceDate = members.get(source)?.date || null;
        if (sourceDate && (!row.newestDate || sourceDate > row.newestDate)) row.newestDate = sourceDate;
        continue;
      }
      if (!members.has(edge.path)) continue;
      const outRow = makeRow(outgoing, source, edge.path, edge.path);
      outRow.visibleCount += edge.visible.length;
      outRow.hiddenCount += edge.hidden.length;
      outRow.positions.push(...edge.visible);
      outRow.hiddenPositions.push(...edge.hidden);
      const sourceDate = members.get(source)?.date || null;
      if (sourceDate && (!outRow.newestDate || sourceDate > outRow.newestDate)) outRow.newestDate = sourceDate;
      outRow.mutual = outRow.mutual || Boolean(edgesBySource.get(edge.path)?.has(source));
      const inRow = makeRow(incoming, edge.path, source, source);
      inRow.visibleCount += edge.visible.length;
      inRow.hiddenCount += edge.hidden.length;
      inRow.positions.push(...edge.visible);
      inRow.hiddenPositions.push(...edge.hidden);
      if (sourceDate && (!inRow.newestDate || sourceDate > inRow.newestDate)) inRow.newestDate = sourceDate;
      inRow.mutual = inRow.mutual || Boolean(edgesBySource.get(edge.path)?.has(source));
    }
  }
  const rank = new Map(order.map((member, index) => [member.path, index]));
  const sortRows = (rows) => [...rows.values()].sort((left, right) => {
    const leftRank = rank.has(left.path) ? rank.get(left.path) : Number.MAX_SAFE_INTEGER;
    const rightRank = rank.has(right.path) ? rank.get(right.path) : Number.MAX_SAFE_INTEGER;
    return leftRank - rightRank || left.title.localeCompare(right.title) || left.path.localeCompare(right.path);
  }).map(recordLinkIndexRowClone);
  for (const member of members.values()) {
    const ownOut = sortRows(outgoing.get(member.path) || new Map());
    const ownIn = sortRows(incoming.get(member.path) || new Map());
    const ownBroken = sortRows(broken.get(member.path) || new Map());
    projected.set(member.path, {
      state: "warm",
      out: ownOut,
      in: ownIn,
      broken: ownBroken,
      hiddenCount: [...ownOut, ...ownIn, ...ownBroken].reduce((sum, row) => sum + row.hiddenCount, 0),
    });
  }
  state.projected = projected;
  state.generation += 1;
  for (const [path, result] of projected) recordLinkIndexRemember(path, result);
}
function recordLinkIndexRemember(path, result) {
  try {
    const key = recordLinkIndexPath(path);
    if (!key) return;
    recordLinkIndexWarmSnapshots.delete(key);
    recordLinkIndexWarmSnapshots.set(key, recordLinkIndexResultClone(result, "warm"));
    while (recordLinkIndexWarmSnapshots.size > RECORD_LINK_INDEX_WARM_LIMIT) {
      recordLinkIndexWarmSnapshots.delete(recordLinkIndexWarmSnapshots.keys().next().value);
    }
  } catch (_) {}
}
function recordLinkIndexReadWarm(path) {
  try {
    const key = recordLinkIndexPath(path);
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
  const notify = (albumPath) => {
    for (const [recordPath, subscribers] of listeners) {
      const state = states.get(albumPath);
      if (!state || recordLinkIndexAlbumForRecord(recordPath) !== albumPath) continue;
      for (const callback of [...subscribers]) {
        try { callback(read(recordPath)); } catch (_) {}
      }
    }
  };
  const refreshAlbum = (albumPath, { refreshAllEdges = false } = {}) => {
    if (disposed) return null;
    const normalized = recordLinkIndexNormalizeAlbumPath(albumPath);
    if (!normalized || !vault || !metadataCache) return null;
    const prior = states.get(normalized) || {
      albumPath: normalized, status: "cold", members: new Map(), edgesBySource: new Map(),
      order: [], projected: new Map(), generation: 0, albumFrontmatter: null,
    };
    const album = albumFrontmatterFor(normalized);
    if (!album.file) {
      prior.status = "unavailable";
      states.set(normalized, prior);
      notify(normalized);
      return prior;
    }
    if (!album.cache || !album.frontmatter) {
      prior.status = "cold";
      states.set(normalized, prior);
      notify(normalized);
      return prior;
    }
    const scanned = scanMembers(normalized);
    if (!scanned.ready) {
      prior.status = "cold";
      states.set(normalized, prior);
      notify(normalized);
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
          notify(normalized);
          return prior;
        }
        nextEdges.set(path, recordLinkIndexSourceEdges(
          path, cache, normalized, metadataCache, vault, resolvedLinks, metadataCache.unresolvedLinks || {}, members,
        ));
      }
      prior.edgesBySource = nextEdges;
    }
    prior.status = "warm";
    states.set(normalized, prior);
    recordLinkIndexProject(prior);
    notify(normalized);
    return prior;
  };
  const updateSource = (pathOrFile) => {
    const path = recordLinkIndexPath(pathOrFile);
    if (!path) return;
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
        notify(albumPath);
        continue;
      }
      const member = recordLinkIndexMemberDescriptor(file, cache, identity, state.albumFrontmatter);
      member.statusEmoji = recordLinkIndexStatusEmoji(member, state.albumFrontmatter);
      state.members.set(path, member);
      state.order = recordLinkIndexOrderMembers(state.members, state.albumFrontmatter);
      state.edgesBySource.set(path, recordLinkIndexSourceEdges(
        path, cache, albumPath, metadataCache, vault, metadataCache.resolvedLinks || {}, metadataCache.unresolvedLinks || {}, state.members,
      ));
      recordLinkIndexProject(state);
      notify(albumPath);
    }
  };
  const refreshResolved = (file) => {
    const path = recordLinkIndexPath(file);
    if (path) {
      updateSource(file);
      return;
    }
    for (const [albumPath, state] of states) {
      if (state.status !== "warm") {
        refreshAlbum(albumPath, { refreshAllEdges: true });
        continue;
      }
      const identityScan = scanMembers(albumPath);
      if (!identityScan.ready) {
        state.status = "cold";
        notify(albumPath);
        continue;
      }
      if (!recordLinkIndexIsSameMembership(state.members, identityScan.members)) {
        refreshAlbum(albumPath, { refreshAllEdges: true });
        continue;
      }
      for (const source of state.members.keys()) {
        const cache = getCache(source);
        if (!cache) {
          state.status = "cold";
          break;
        }
        state.edgesBySource.set(source, recordLinkIndexSourceEdges(
          source, cache, albumPath, metadataCache, vault, metadataCache.resolvedLinks || {}, metadataCache.unresolvedLinks || {}, state.members,
        ));
      }
      if (state.status === "warm") {
        recordLinkIndexProject(state);
        notify(albumPath);
      } else notify(albumPath);
    }
  };
  const membershipChanged = (path) => {
    const normalized = recordLinkIndexPath(path);
    if (!normalized) return;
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
      const scan = scanMembers(albumPath);
      if (!scan.ready) {
        state.status = "cold";
        notify(albumPath);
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
      let active = true;
      return () => {
        if (!active) return false;
        active = false;
        subscribers.delete(callback);
        if (!subscribers.size) listeners.delete(path);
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
    return true;
  };
  const controller = {
    read,
    subscribe,
    dispose,
    refresh: (...args) => {
      try { return refreshResolved(...args); } catch (_) { return null; }
    },
    states,
  };
  if (!vault || !metadataCache || typeof metadataCache.getFileCache !== "function"
    || typeof vault.getMarkdownFiles !== "function") return controller;
  rememberEvent(metadataCache, "changed", (file) => updateSource(file));
  rememberEvent(metadataCache, "resolved", (file) => refreshResolved(file));
  rememberEvent(metadataCache, "deleted", (file) => membershipChanged(file?.path || file));
  rememberEvent(vault, "create", (file) => membershipChanged(file?.path || file));
  rememberEvent(vault, "delete", (file) => membershipChanged(file?.path || file));
  rememberEvent(vault, "rename", (file, oldPath) => {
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
  recordLinkIndexPluginControllers.clear?.();
}

function recordLinkIndexStripMarkdown(value) {
  return String(value || "")
    .replace(/!?(\[\[)([^\]|]+)(?:\|([^\]]*))?\]\]/g, (_all, _open, target, label) => label || String(target).split("/").pop())
    .replace(/!?\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<https?:\/\/[^>]+>/gi, "")
    .replace(/\*\*|__|~~|\*|\`/g, "")
    .replace(/_{1,2}/g, (marker, offset, source) => {
      const word = (character) => character && /[\p{L}\p{N}]/u.test(character);
      return word(source[offset - 1]) && word(source[offset + marker.length]) ? marker : "";
    })
    .replace(/^\s{0,3}(?:[-+*]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?/, "")
    .replace(/\s+/g, " ")
    .trim();
}

// Pure and on demand: sourceText is supplied by the cabinet, never loaded by
// the index. Return the bullet containing the indexed mention, without stamps
// or Markdown syntax, on one clamped line.
function recordLinkIndexSnippet(sourceText, position, options = {}) {
  try {
    const lines = String(sourceText == null ? "" : sourceText).split(/\r?\n/);
    const line = Number(position?.line);
    if (!Number.isInteger(line) || line < 0 || line >= lines.length) return "";
    const bulletPattern = /^(\s*)(?:[-+*]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?/;
    let start = line;
    while (start >= 0 && !bulletPattern.test(lines[start])) {
      if (!String(lines[start]).trim() || /^\s{0,3}(?:#{1,6}\s|\x60{3}|~{3})/.test(lines[start])) return "";
      start -= 1;
    }
    if (start < 0) return "";
    const startMatch = bulletPattern.exec(lines[start]);
    const indent = startMatch ? startMatch[1].length : 0;
    const pieces = [];
    for (let index = start; index < lines.length; index += 1) {
      const current = lines[index];
      if (index > start && (!String(current).trim() || /^\s{0,3}(?:#{1,6}\s|\x60{3}|~{3})/.test(current))) break;
      const match = bulletPattern.exec(current);
      if (index > start && match && match[1].length <= indent) break;
      pieces.push(index === start ? current.replace(bulletPattern, "") : current.trim());
    }
    let text = pieces.join(" ").replace(/\*\*\s*\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:?\d{2}(?::?\d{2})?)?\s*\*\*/g, "");
    text = text.replace(/\[(?:date|created|stamp)::?\s*[^\]]+\]/gi, "");
    text = recordLinkIndexStripMarkdown(text);
    const limit = Number.isInteger(options.limit) && options.limit > 0
      ? Math.min(options.limit, 500)
      : RECORD_LINK_INDEX_SNIPPET_LIMIT;
    if (text.length > limit) text = `${text.slice(0, Math.max(1, limit - 1)).trimEnd()}…`;
    return text;
  } catch (_) {
    return "";
  }
}
