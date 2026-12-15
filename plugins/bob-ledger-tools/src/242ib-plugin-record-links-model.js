// Synchronous, read-only same-album Record Link index. It indexes only
// metadata-cache edges; source note bodies are read only by the pure snippet
// helper when a cabinet asks for one. Runtime (project, subscriptions, events)
// lives in 242ic so each hand-edited fragment stays at or below 1000 lines.
const RECORD_LINK_INDEX_WARM_LIMIT = 512;
const RECORD_LINK_INDEX_SNIPPET_LIMIT = 180;
const recordLinkIndexPluginControllers = new WeakMap();
const recordLinkIndexWarmSnapshots = new Map();
const recordLinkIndexPinnedSnapshots = new Map();
const recordLinkIndexPinCounts = new Map();
function recordLinkIndexPinnedSnapshotForTests(path) {
  return recordLinkIndexPinnedSnapshots.has(recordLinkIndexPath(path));
}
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
// Obsidian ListItemCache.parent is the parent item's start line, not an
// array index. Root items carry a negative value.
function recordLinkIndexParentIndex(item, items) {
  try {
    const parent = item?.parent;
    if (!Number.isInteger(parent) || parent < 0) return -1;
    const list = Array.isArray(items) ? items : [];
    const byLine = list.findIndex((candidate) => candidate?.position?.start?.line === parent);
    return byLine;
  } catch (_) {
    return -1;
  }
}
function recordLinkIndexWalkAncestors(start, parentOf, visit) {
  try {
    const cap = Array.isArray(parentOf) ? parentOf.length : 0;
    const visited = new Set();
    let current = start;
    let steps = 0;
    while (Number.isInteger(current) && current >= 0 && steps++ <= cap) {
      if (visited.has(current)) break;
      visited.add(current);
      if (visit && visit(current) === true) return visited;
      const next = parentOf[current];
      if (next === current) break;
      current = next;
    }
  } catch (_) {}
  return null;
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
        recordLinkIndexWalkAncestors(index, parentOf, (current) => {
          if (current === root) {
            subtree.add(index);
            return true;
          }
          return false;
        });
      }
      let first = startLine(items[root]);
      let last = endLine(items[root]);
      for (const index of subtree) {
        if (Number.isInteger(startLine(items[index]))) first = Math.min(first, startLine(items[index]));
        if (Number.isInteger(endLine(items[index]))) last = Math.max(last, endLine(items[index]));
      }
      if (!Number.isInteger(first) || !Number.isInteger(last)) continue;
      let taskMarker = false;
      recordLinkIndexWalkAncestors(root, parentOf, (current) => {
        if (tagsByLine.get(startLine(items[current]))?.has("#task")) taskMarker = true;
        return false;
      });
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
// Optional ` · 🤖 NAME` interior after the stamp (agent-signed record notes).
// NAME is the reader alphabet only: [A-Za-z0-9][A-Za-z0-9._@+-]{0,63}.
const RECORD_LINK_INDEX_ITALIC_STAMP =
  /^\s*\*(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:\d{2}(?::\d{2})?)?(?: · 🤖 [A-Za-z0-9][A-Za-z0-9._@+-]{0,63})?\*\s*—\s*/;
const RECORD_LINK_INDEX_BOLD_STAMP =
  /^\s*\*\*\s*(\d{4}-\d{2}-\d{2})(?:[ T]\d{2}:?\d{2}(?::?\d{2})?)?\s*\*\*/;
function recordLinkIndexStampDate(text) {
  try {
    const raw = String(text || "");
    const italic = RECORD_LINK_INDEX_ITALIC_STAMP.exec(raw);
    if (italic) return italic[1];
    const bold = RECORD_LINK_INDEX_BOLD_STAMP.exec(raw);
    if (bold) return bold[1];
  } catch (_) {}
  return null;
}
function recordLinkIndexStripStampLead(text) {
  try {
    let raw = String(text || "");
    raw = raw.replace(RECORD_LINK_INDEX_ITALIC_STAMP, "");
    raw = raw.replace(/\*\*\s*\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:?\d{2}(?::?\d{2})?)?\s*\*\*/g, "");
    return raw;
  } catch (_) {
    return String(text || "");
  }
}
function recordLinkIndexBulletPattern() {
  return /^(\s*)(?:[-+*]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?/;
}
function recordLinkIndexFirstLevelItem(items, line) {
  try {
    const list = Array.isArray(items) ? items : [];
    let index = list.findIndex((item) => item?.position?.start?.line === line);
    if (index < 0) {
      index = list.findIndex((item) => {
        const from = item?.position?.start?.line;
        const to = item?.position?.end?.line;
        return Number.isInteger(from) && Number.isInteger(to) && from <= line && line <= to;
      });
    }
    if (index < 0) return null;
    const parentOf = list.map((item) => recordLinkIndexParentIndex(item, list));
    let root = index;
    recordLinkIndexWalkAncestors(index, parentOf, (current) => {
      root = current;
      return false;
    });
    return list[root] || null;
  } catch (_) {
    return null;
  }
}
function recordLinkIndexMentionDateFromText(sourceText, line) {
  try {
    return recordLinkIndexMentionStamp(sourceText, { line, ch: 0 });
  } catch (_) {
    return null;
  }
}
function recordLinkIndexFrontmatterMentionPosition(item, cache) {
  try {
    const start = cache?.frontmatterPosition?.start;
    const key = String(item?.key || "");
    if (start && Number.isInteger(start.line) && Number.isInteger(start.col)) {
      return { line: start.line, ch: start.col, key };
    }
  } catch (_) {}
  return { line: 0, ch: 0, key: String(item?.key || "") };
}
function recordLinkIndexCollectMentions(path, cache, albumPath, sourceText = "") {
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
        const target = String(item?.link || "").trim();
        if (!target) continue;
        if (source.frontmatter) {
          if (["parent", "type"].includes(String(item?.key || "").toLowerCase())) continue;
          const position = recordLinkIndexFrontmatterMentionPosition(item, cache);
          const key = `fm:${position.line}:${position.ch}:${position.key}:${recordLinkIndexLinkTarget(item)}`;
          if (seen.has(key)) continue;
          seen.add(key);
          mentions.push({ target, position, hidden: false, date: null, frontmatter: true });
          continue;
        }
        const position = recordLinkIndexPosition(item);
        if (!position) continue;
        if (walkLines.has(position.line)) continue;
        const key = `${position.line}:${position.ch}:${recordLinkIndexLinkTarget(item)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        mentions.push({
          target,
          position,
          hidden: recordLinkIndexLineHidden(position.line, hiddenRanges),
          date: recordLinkIndexMentionDateFromText(sourceText, position.line),
          frontmatter: false,
        });
      }
    }
  } catch (_) {}
  return mentions;
}
function recordLinkIndexPositionClone(position) {
  const cloned = { line: Number(position?.line), ch: Number(position?.ch) };
  if (position && position.date) cloned.date = position.date;
  if (position && position.key) cloned.key = position.key;
  if (position?.frontmatter === true) cloned.frontmatter = true;
  return cloned;
}
function recordLinkIndexHostGroupClone(value) {
  try {
    if (value && typeof value === "object") return { key: String(value.key || ""), label: String(value.label || "") };
  } catch (_) {}
  return { key: "", label: "" };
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
    positions: (Array.isArray(row.positions) ? row.positions : []).map(recordLinkIndexPositionClone),
    hiddenPositions: (Array.isArray(row.hiddenPositions) ? row.hiddenPositions : []).map(recordLinkIndexPositionClone),
  };
}
function recordLinkIndexResultClone(result, stateOverride = null) {
  return {
    state: stateOverride || result?.state || "unavailable",
    out: (Array.isArray(result?.out) ? result.out : []).map(recordLinkIndexRowClone),
    in: (Array.isArray(result?.in) ? result.in : []).map(recordLinkIndexRowClone),
    broken: (Array.isArray(result?.broken) ? result.broken : []).map(recordLinkIndexRowClone),
    hiddenCount: Number(result?.hiddenCount) || 0,
    hostGroup: recordLinkIndexHostGroupClone(result?.hostGroup),
  };
}
function recordLinkIndexEmpty(state) {
  return { state, out: [], in: [], broken: [], hiddenCount: 0, hostGroup: { key: "", label: "" } };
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
function recordLinkIndexRowSignature(row) {
  try {
    return [
      row.path,
      row.title,
      row.statusEmoji || "",
      (row.group && row.group.key) || "",
      (row.group && row.group.label) || "",
      row.mutual === true,
      Number(row.visibleCount) || 0,
      Number(row.hiddenCount) || 0,
      row.newestDate || null,
      (Array.isArray(row.positions) ? row.positions : []).map((position) => [position.line, position.ch, position.date || "", position.frontmatter === true]),
      (Array.isArray(row.hiddenPositions) ? row.hiddenPositions : []).map((position) => [position.line, position.ch, position.date || "", position.frontmatter === true]),
    ];
  } catch (_) {
    return [row && row.path];
  }
}
function recordLinkIndexResultSignature(result) {
  try {
    const hostGroup = result?.hostGroup && typeof result.hostGroup === "object"
      ? [result.hostGroup.key || "", result.hostGroup.label || ""]
      : ["", ""];
    return JSON.stringify({
      state: result?.state || "",
      hiddenCount: Number(result?.hiddenCount) || 0,
      hostGroup,
      out: (Array.isArray(result?.out) ? result.out : []).map(recordLinkIndexRowSignature),
      in: (Array.isArray(result?.in) ? result.in : []).map(recordLinkIndexRowSignature),
      broken: (Array.isArray(result?.broken) ? result.broken : []).map(recordLinkIndexRowSignature),
    });
  } catch (_) {
    return "";
  }
}
function recordLinkIndexHiddenLineSet(sourceText) {
  const hidden = new Set();
  try {
    const lines = String(sourceText == null ? "" : sourceText).split(/\r?\n/);
    const bullet = /^(\s*)(?:[-+*]|\d+[.)])\s+(?:\[[ xX-]\]\s+)?(.*)$/;
    const isHide = (text) => /(?:^|\s)#hide(?:\s|$)/.test(String(text || ""));
    const isTask = (text, raw) => /(?:^|\s)#task(?:\s|$)/.test(String(text || ""))
      || /^\s*(?:[-+*]|\d+[.)])\s+\[[ xX-]\]/.test(String(raw || ""));
    for (let index = 0; index < lines.length; index += 1) {
      const match = bullet.exec(lines[index]);
      if (!match) continue;
      const content = match[2] || "";
      if (!isHide(content) || isTask(content, lines[index])) continue;
      const indent = match[1].length;
      hidden.add(index);
      for (let next = index + 1; next < lines.length; next += 1) {
        const raw = lines[next];
        if (!String(raw).trim()) continue;
        if (/^\s{0,3}(?:#{1,6}\s|```|~~~)/.test(raw)) break;
        const child = bullet.exec(raw);
        if (child) {
          if (child[1].length <= indent) break;
          hidden.add(next);
          continue;
        }
        hidden.add(next);
      }
    }
  } catch (_) {}
  return hidden;
}
function recordLinkIndexFirstLevelBulletLine(lines, line) {
  try {
    const bullet = recordLinkIndexBulletPattern();
    if (!Number.isInteger(line) || line < 0 || line >= lines.length) return -1;
    let start = line;
    while (start >= 0 && !bullet.test(lines[start])) {
      if (!String(lines[start]).trim() || /^\s{0,3}(?:#{1,6}\s|```|~~~)/.test(lines[start])) return -1;
      start -= 1;
    }
    if (start < 0) return -1;
    let indent = (bullet.exec(lines[start]) || ["", ""])[1].length;
    while (start > 0 && indent > 0) {
      let prev = start - 1;
      let parent = -1;
      while (prev >= 0) {
        const raw = String(lines[prev]);
        if (!raw.trim()) {
          prev -= 1;
          continue;
        }
        if (/^\s{0,3}(?:#{1,6}\s|```|~~~)/.test(raw)) return -1;
        const previousBullet = bullet.exec(raw);
        if (previousBullet) {
          const previousIndent = previousBullet[1].length;
          if (previousIndent < indent) {
            parent = prev;
            break;
          }
        } else if ((raw.match(/^\s*/) || [""])[0].length < indent) {
          // A top-level paragraph, heading, or other content closes the list.
          return -1;
        }
        // Same-level siblings and their deeper subtrees are not ancestors.
        prev -= 1;
      }
      if (parent < 0) return -1;
      start = parent;
      indent = (bullet.exec(lines[start]) || ["", ""])[1].length;
    }
    return start;
  } catch (_) {
    return -1;
  }
}
function recordLinkIndexMentionStamp(sourceText, position) {
  try {
    const lines = String(sourceText == null ? "" : sourceText).split(/\r?\n/);
    const start = recordLinkIndexFirstLevelBulletLine(lines, Number(position?.line));
    if (start < 0) return null;
    const text = String(lines[start]).replace(recordLinkIndexBulletPattern(), "");
    return recordLinkIndexStampDate(text);
  } catch (_) {
    return null;
  }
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
// or Markdown syntax, on one clamped line. Hidden #hide subtrees never appear.
function recordLinkIndexSnippet(sourceText, position, options = {}) {
  try {
    const lines = String(sourceText == null ? "" : sourceText).split(/\r?\n/);
    const line = Number(position?.line);
    if (!Number.isInteger(line) || line < 0 || line >= lines.length) return "";
    const hidden = recordLinkIndexHiddenLineSet(sourceText);
    if (hidden.has(line)) return "";
    const bulletPattern = recordLinkIndexBulletPattern();
    let start = line;
    while (start >= 0 && !bulletPattern.test(lines[start])) {
      if (!String(lines[start]).trim() || /^\s{0,3}(?:#{1,6}\s|\x60{3}|~{3})/.test(lines[start])) return "";
      start -= 1;
    }
    if (start < 0) return "";
    if (hidden.has(start)) return "";
    const startMatch = bulletPattern.exec(lines[start]);
    const indent = startMatch ? startMatch[1].length : 0;
    const pieces = [];
    for (let index = start; index < lines.length; index += 1) {
      const current = lines[index];
      if (index > start && (!String(current).trim() || /^\s{0,3}(?:#{1,6}\s|\x60{3}|~{3})/.test(current))) break;
      const match = bulletPattern.exec(current);
      if (index > start && match && match[1].length <= indent) break;
      if (hidden.has(index)) continue;
      pieces.push((match ? current.replace(bulletPattern, "") : current).trim());
    }
    let text = recordLinkIndexStripStampLead(pieces.join(" "));
    text = text.replace(/\[(?:date|created|created_at|closed_at|stamp)::?\s*[^\]]+\]/gi, "");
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
