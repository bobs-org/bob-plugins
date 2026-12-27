// --- Task link marks: the target resolver --------------------------------
// `BobLedgerToolsTaskLinkMarksResolveMixin`, installed in
// `310-install-methods.js`. Owned by the `docs/task-link-marks.md`
// display contract in bob-cli (bob-cli-f5 phase `live_preview`). One
// resolver with three sources, in this order: the live editor document
// (same-note targets in Live Preview), the Tasks memo through
// `dependencyTasksIndex()` (with duplicate keys neutral), and the
// metadata cache. A target that is no task may be a requirement: only a
// note's text can tell, so the same live document or the TODO store's scan of
// the note answers. It never reads a file from disk, never throws, and is
// truthful or neutral: any doubt resolves to null (no mark).

// Per-cache-object line indexes for the metadata fallback, so a target
// note with hundreds of list items is scanned once per cache object.
const TASK_LINK_MARK_CACHE_INDEX = new WeakMap();

function taskLinkMarkCacheLineIndex(cache) {
  try {
    if (!cache || typeof cache !== "object") {
      return null;
    }
    const known = TASK_LINK_MARK_CACHE_INDEX.get(cache);
    if (known) {
      return known;
    }
    const items = new Map();
    for (const item of Array.isArray(cache.listItems) ? cache.listItems : []) {
      try {
        const start = item && item.position && item.position.start;
        if (start && Number.isInteger(start.line) && !items.has(start.line)) {
          items.set(start.line, item);
        }
      } catch (error) {
        continue;
      }
    }
    const tags = new Map();
    for (const entry of Array.isArray(cache.tags) ? cache.tags : []) {
      try {
        const start = entry && entry.position && entry.position.start;
        if (!start || !Number.isInteger(start.line) || typeof entry.tag !== "string") {
          continue;
        }
        const seen = tags.get(start.line);
        if (seen) {
          seen.add(entry.tag);
        } else {
          tags.set(start.line, new Set([entry.tag]));
        }
      } catch (error) {
        continue;
      }
    }
    const links = new Map();
    for (const entry of Array.isArray(cache.links) ? cache.links : []) {
      try {
        const start = entry && entry.position && entry.position.start;
        if (!start || !Number.isInteger(start.line)) continue;
        const line = links.get(start.line);
        if (line) line.push(entry);
        else links.set(start.line, [entry]);
      } catch (error) {
        continue;
      }
    }
    for (const entries of links.values()) {
      entries.sort((left, right) => {
        const a = left && left.position && left.position.start;
        const b = right && right.position && right.position.start;
        return Number(a && a.col || 0) - Number(b && b.col || 0);
      });
    }
    const built = { items, tags, links };
    try {
      TASK_LINK_MARK_CACHE_INDEX.set(cache, built);
    } catch (error) {
      // An unkeyable cache object still returns a correct index.
    }
    return built;
  } catch (error) {
    return null;
  }
}

// Only a complete wikilink in `original` proves an agent link. The cache
// also gives plain Markdown links the same `link` destination.
function taskLinkMarkCachedAgentTokens(cache, line) {
  try {
    const index = taskLinkMarkCacheLineIndex(cache);
    const entries = index && index.links instanceof Map ? index.links.get(line) : null;
    const out = [];
    for (const entry of Array.isArray(entries) ? entries : []) {
      try {
        const original = typeof entry.original === "string" ? entry.original : "";
        const [token] = agentLinkTokens(original);
        if (token && token.start === 0 && token.end === original.length) {
          out.push(Object.freeze({ pathPart: token.pathPart, stem: token.stem }));
        }
      } catch (error) {
        continue;
      }
    }
    return Object.freeze(out);
  } catch (error) {
    return Object.freeze([]);
  }
}

// The start line of block `id` in a metadata-cache entry, matched the
// way `relationIndexHasCachedBlock` does (the exact id, `^id`, the
// lower-cased id, then any block whose own `id` equals it), or null.
function taskLinkMarkCachedBlockLine(cache, id) {
  try {
    const blocks = cache && cache.blocks;
    if (!blocks || typeof blocks !== "object") {
      return null;
    }
    let block = null;
    for (const name of [id, "^" + id, id.toLowerCase()]) {
      if (Object.prototype.hasOwnProperty.call(blocks, name)) {
        block = blocks[name];
        break;
      }
    }
    if (!block) {
      block = Object.values(blocks).find(
        (item) => item && String(item.id || "").replace(/^\^/u, "") === id,
      );
    }
    const start = block && block.position && block.position.start;
    return start && Number.isInteger(start.line) ? start.line : null;
  } catch (error) {
    return null;
  }
}

class BobLedgerToolsTaskLinkMarksResolveMixin {
  // The vault path `linkpath` resolves to from `sourcePath` (an empty
  // linkpath is the source note), or null when it does not resolve to a
  // Markdown file. Never throws.
  taskLinkMarkResolvePath(linkpath, sourcePath) {
    try {
      const source = String(sourcePath || "");
      const target = String(linkpath || "").trim();
      if (target === "") {
        return source !== "" && /\.md$/iu.test(source) ? source : null;
      }
      const metadataCache = this.app && this.app.metadataCache;
      if (!metadataCache || typeof metadataCache.getFirstLinkpathDest !== "function") {
        return null;
      }
      const dest = metadataCache.getFirstLinkpathDest(target, source);
      if (!dest || typeof dest.path !== "string" || dest.path === "") {
        return null;
      }
      if (typeof dest.extension === "string" && dest.extension.toLowerCase() !== "md") {
        return null;
      }
      return /\.md$/iu.test(dest.path) ? dest.path : null;
    } catch (error) {
      return null;
    }
  }

  // The Tasks status type (`DONE`, `CANCELLED`, ...) of the first memo
  // task carrying checkbox `symbol`, for symbols outside ` *\/?xX-`.
  // Memoised per Tasks snapshot. Never throws.
  taskLinkMarkStatusTypeFor(symbol) {
    try {
      const memo = this.freshnessEnsureMemo();
      const tasks = memo && Array.isArray(memo.tasks) ? memo.tasks : [];
      let cache = this.taskLinkMarkStatusTypes;
      if (!cache || cache.tasks !== tasks) {
        cache = { tasks, types: new Map() };
        this.taskLinkMarkStatusTypes = cache;
      }
      if (cache.types.has(symbol)) {
        return cache.types.get(symbol);
      }
      let type = null;
      for (const task of tasks) {
        try {
          if (planTaskStatusSymbol(task) === symbol) {
            type = task.status && typeof task.status.type === "string" ? task.status.type : null;
            break;
          }
        } catch (error) {
          continue;
        }
      }
      cache.types.set(symbol, type);
      return type;
    } catch (error) {
      return null;
    }
  }

  // Source 2: the Tasks memo. A hit is a `#task` line (the Tasks global
  // filter), re-checked against the row's own markdown so a `#task` in
  // inline code never rings. Returns `{state, title, lineText}`, null for a
  // neutral verdict, or undefined for a miss.
  taskLinkMarkFromMemo(key) {
    try {
      const index = this.dependencyTasksIndex();
      if (!(index instanceof Map) || !index.has(key)) {
        return undefined;
      }
      if (this.dependencyTasksDuplicateKeys().has(key)) {
        return null;
      }
      const task = index.get(key);
      const markdown = task && typeof task.originalMarkdown === "string" ? task.originalMarkdown : null;
      if (markdown !== null) {
        const parsed = taskLinkMarkParseTaskLine(markdown);
        if (!parsed || !parsed.hasTask) {
          return null;
        }
      }
      const type = task && task.status && typeof task.status.type === "string" ? task.status.type : null;
      const state = taskLinkMarkStateFromSymbol(planTaskStatusSymbol(task), type);
      if (!state) {
        return null;
      }
      const description = planTaskDescription(task);
      const title = markdown !== null ? markdown : description;
      return {
        state,
        title: typeof title === "string" && title.trim() !== "" ? title : null,
        lineText: markdown === null ? "" : markdown,
      };
    } catch (error) {
      return undefined;
    }
  }

  // Source 3: the metadata cache. `blocks[id]` gives the line,
  // `listItems` the checkbox char on it, and `tags` must hold `#task` on
  // that line. Keep the cache and line for optional agent extraction.
  taskLinkMarkFromCache(path, id) {
    try {
      const metadataCache = this.app && this.app.metadataCache;
      if (!metadataCache || typeof metadataCache.getCache !== "function") {
        return null;
      }
      const cache = metadataCache.getCache(path);
      const line = taskLinkMarkCachedBlockLine(cache, id);
      if (line === null) {
        return null;
      }
      const index = taskLinkMarkCacheLineIndex(cache);
      const item = index && index.items.get(line);
      const symbol = item && typeof item.task === "string" && item.task !== "" ? item.task[0] : null;
      if (symbol === null) {
        return null;
      }
      const tags = index.tags.get(line);
      if (!tags || !tags.has("#task")) {
        return null;
      }
      const state = taskLinkMarkStateFromSymbol(
        symbol,
        /^[ *\/?xX-]$/.test(symbol) ? null : this.taskLinkMarkStatusTypeFor(symbol),
      );
      return state ? { state, title: null, cache, line } : null;
    } catch (error) {
      return null;
    }
  }

  // The requirement `^id` names in another note, or null. The metadata cache
  // only rules targets out: a paragraph, a bullet or a task never makes the
  // store follow its note. An unread note answers null, and the store asks for
  // a refresh once it knows better.
  taskLinkReqFor(path, id) {
    const metadataCache = this.app && this.app.metadataCache;
    if (!metadataCache || typeof metadataCache.getCache !== "function") return null;
    const cache = metadataCache.getCache(path);
    const line = taskLinkMarkCachedBlockLine(cache, id);
    const index = line === null ? null : taskLinkMarkCacheLineIndex(cache);
    const item = index && index.items.get(line);
    if (!item || typeof item.task !== "string" || item.task === "") return null;
    const note = this.taskTodoNote(path);
    return (note && note.reqs.get(id)) || null;
  }

  // `taskLinkMarkResolve({linkpath, blockId, sourcePath, liveDoc, liveReqs})`
  // returns a frozen `{key, state, title, targetPath}` when the link
  // provably targets exactly one `#task` line or one requirement, else null.
  // A requirement's states are `taskLinkReqStateLabel`'s, and `liveReqs()` is
  // the `taskLinkReqIndex` of `liveDoc`. `liveDoc` is a
  // `taskLinkMarkLiveDocModel` of the editor's own document; when the
  // link targets that same file it is authoritative (a same-note status
  // change shows before any save). The title may come from a description,
  // so only use explicit raw text or a proven cached link for agent marks.
  // No agent works on a requirement, so agent marks never see one.
  taskLinkMarkResolve(input, includeAgentLinks = false) {
    try {
      const options = input && typeof input === "object" ? input : {};
      const id = String(options.blockId || "");
      if (id === "" || !/^[A-Za-z0-9-]+$/u.test(id)) {
        return null;
      }
      const sourcePath = String(options.sourcePath || "");
      const targetPath = this.taskLinkMarkResolvePath(options.linkpath, sourcePath);
      if (!targetPath) {
        return null;
      }
      const key = targetPath + "\u0000" + id;
      let hit;
      let lineText = "";
      const live = Boolean(options.liveDoc) && sourcePath !== "" && sameVaultPath(targetPath, sourcePath);
      if (live) {
        hit = taskLinkMarkLiveLookup(options.liveDoc, id, (symbol) =>
          this.taskLinkMarkStatusTypeFor(symbol),
        );
        if (hit) lineText = hit.title;
      } else {
        hit = this.taskLinkMarkFromMemo(key);
        if (hit === undefined) hit = this.taskLinkMarkFromCache(targetPath, id);
        if (hit) lineText = hit.lineText || "";
      }
      if (!hit && !includeAgentLinks) {
        hit = live
          ? typeof options.liveReqs === "function" && options.liveReqs().get(id)
          : this.taskLinkReqFor(targetPath, id);
      }
      if (!hit) return null;
      const result = { key, state: hit.state, title: hit.title, targetPath };
      if (!includeAgentLinks) return Object.freeze(result);

      let agents = [];
      if (hit.state !== "done" && hit.state !== "cancelled") {
        if (lineText) {
          agents = agentLinkTokens(lineText).map(({ pathPart, stem }) => Object.freeze({ pathPart, stem }));
        } else {
          try {
            const cache = hit.cache || this.app.metadataCache.getCache(targetPath);
            const line = hit.line ?? taskLinkMarkCachedBlockLine(cache, id);
            if (line !== null) agents = taskLinkMarkCachedAgentTokens(cache, line);
          } catch (error) {
            // A memo verdict still stands when the cache is unavailable.
          }
        }
      }
      return Object.freeze({ ...result, lineText, agents: Object.freeze(agents) });
    } catch (error) {
      return null;
    }
  }

  // The ring and its agent mark share one verdict.
  taskLinkAgentTargetResolve(input) {
    return this.taskLinkMarkResolve(input, true);
  }
}
