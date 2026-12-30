// Shared agent-ID index and ranker (bob-task-agent-ids-twin-v1). Byte-identical
// copies live in block-id-prompt and bob-navigation-hotkeys, after the
// agent-link stripper twin whose helpers it uses.
// Port of bob-cli `src/native/task_agent_ids.rs`. The contract is "Find a task
// by its agent" in bob-cli's `docs/agents.md`, pinned by
// `scripts/fixtures/task_agent_ids/vectors.json`.
// An agent ID is a bead, agent name, note stem, or the bead a run was launched
// for. A task's IDs come from the agent links on its own line, then from the
// agent notes whose `task:` names it. Nothing here throws into a picker.

const TASK_AGENT_ID_GLYPH = "🤖";
// The weakest ID score that outranks every ordinary match.
const TASK_AGENT_ID_STRONG = 4;

// ---- Rank ----

// Where an ID's number starts: 0 for an ID that is only a number.
function taskAgentIdNumberStart(lowerId) {
  const ends = [lowerId.indexOf("."), lowerId.indexOf("--")].filter((at) => at !== -1);
  const head = ends.length > 0 ? lowerId.slice(0, Math.min(...ends)) : lowerId;
  return head.lastIndexOf("-") + 1;
}

// How well one typed term names an ID, or 0 for a miss: 6 is the ID, 5 the ID
// plus a child or role suffix, 4 a start that reaches the number, 3 the
// number, 2 its start, and 1 a start of the project part.
function taskAgentIdScore(id, term) {
  const own = String(id || "").toLowerCase();
  const typed = String(term || "").toLowerCase();
  if (!typed || !own) return 0;
  if (typed === own) return 6;
  if (typed.startsWith(own)) {
    const rest = typed.slice(own.length);
    if (rest.startsWith(".") || rest.startsWith("--") || rest === "-") return 5;
  }
  const numberStart = taskAgentIdNumberStart(own);
  if (numberStart > 0 && typed.length > numberStart && own.startsWith(typed)) return 4;
  const number = own.slice(numberStart);
  if (number === typed) return 3;
  if (number.startsWith(typed)) return 2;
  return own.slice(0, numberStart).startsWith(typed) ? 1 : 0;
}

// The part of the ID a row highlights for a term of that score. A term longer
// than the ID (5) highlights all of it.
function taskAgentIdHit(id, term, score) {
  const start = score === 3 || score === 2 ? taskAgentIdNumberStart(id.toLowerCase()) : 0;
  const end = score >= 5 ? id.length : Math.min(id.length, start + term.length);
  return { id, start, end };
}

// A query's lowercase terms. A lone robot is dropped, so a pasted
// `🤖 sase-281` searches for `sase-281`.
function taskAgentIdTerms(query) {
  return String(query === null || query === undefined ? "" : query)
    .toLowerCase()
    .split(/\s+/)
    .filter((term) => term !== "" && term !== TASK_AGENT_ID_GLYPH);
}

function bestTaskAgentId(ids, term) {
  let best = null;
  for (let index = 0; index < ids.length; index += 1) {
    const score = taskAgentIdScore(ids[index], term);
    if (score > 0 && (best === null || score > best.score)) best = { index, score };
  }
  return best;
}

// The ID a row shows: the strongest that won a term, earlier IDs on a tie.
function strongerTaskAgentId(shown, best, ids, term) {
  if (shown && (shown.score > best.score || (shown.score === best.score && shown.index <= best.index))) {
    return shown;
  }
  return { ...best, hit: taskAgentIdHit(ids[best.index], term, best.score) };
}

// Match a picker that scores each term and adds the scores up. `fieldScore`
// gives a term's best ordinary score, higher better, and a negative number or
// null for a miss. Null when a term matches nothing, else `{ strong, total,
// agent }`: `strong` is the best ID score of 4 to 6 (or 0) and sorts ahead of
// `total`; `agent` is the ID to show, or null.
function matchTaskAgentTerms(ids, terms, fieldScore) {
  let strong = 0;
  let total = 0;
  let shown = null;
  for (const term of terms) {
    const best = bestTaskAgentId(ids, term);
    const field = fieldScore(term);
    const fieldValue = typeof field === "number" && field >= 0 ? field : -1;
    const idValue = best ? best.score : -1;
    if (fieldValue < 0 && idValue < 0) return null;
    total += Math.max(fieldValue, idValue);
    if (idValue >= TASK_AGENT_ID_STRONG) strong = Math.max(strong, idValue);
    if (idValue > fieldValue) shown = strongerTaskAgentId(shown, best, ids, term);
  }
  return { strong, total, agent: shown ? shown.hit : null };
}

// Match a picker that compares its whole query with each field. `fieldRank`
// ranks a lowercase text, 0 best and null for a miss; `weakRank` places an ID
// score of 1 to 3 on that scale. A query that names an ID is read term by term
// and every term must match; other queries keep the picker's own answer. Null
// for a miss, else `{ strong, rank, agent }` for `compareTaskAgentMatches`.
function matchTaskAgentQuery(ids, query, fieldRank, weakRank = () => 0) {
  const lower = String(query === null || query === undefined ? "" : query).toLowerCase();
  const terms = taskAgentIdTerms(lower);
  const rankOf = (text) => {
    const rank = fieldRank(text);
    return typeof rank === "number" ? rank : null;
  };
  const plainRank = rankOf(lower.includes(TASK_AGENT_ID_GLYPH) ? terms.join(" ") : lower);
  const plain = plainRank === null ? null : { strong: 0, rank: plainRank, agent: null };
  if (!ids || ids.length === 0) return plain;
  let strong = 0;
  let rank = 0;
  let namesId = false;
  let shown = null;
  for (const term of terms) {
    const best = bestTaskAgentId(ids, term);
    const field = rankOf(term);
    if (!best && field === null) return plain;
    const idRank = best ? weakRank(Math.min(best.score, 3)) : null;
    if (best) {
      namesId = true;
      if (best.score >= TASK_AGENT_ID_STRONG) strong = Math.max(strong, best.score);
      if (best.score >= TASK_AGENT_ID_STRONG || field === null || idRank < field) {
        shown = strongerTaskAgentId(shown, best, ids, term);
      }
    }
    rank = Math.max(rank, Math.min(...[idRank, field].filter((value) => value !== null)));
  }
  if (!namesId) return plain;
  const byId = { strong, rank, agent: shown ? shown.hit : null };
  return plain && compareTaskAgentMatches(plain, byId) <= 0 ? plain : byId;
}

function compareTaskAgentMatches(left, right) {
  return right.strong - left.strong || left.rank - right.rank;
}

// The ID cut around its highlight, for a renderer.
function taskAgentIdParts(agent) {
  return [
    { text: agent.id.slice(0, agent.start), match: false },
    { text: agent.id.slice(agent.start, agent.end), match: true },
    { text: agent.id.slice(agent.end), match: false },
  ].filter((part) => part.text !== "");
}

// ---- Facts ----

function taskAgentWithoutExtension(path) {
  return path.endsWith(".md") ? path.slice(0, -3) : path;
}

function taskAgentStem(path) {
  return path.slice(path.lastIndexOf("/") + 1);
}

// The agent links on a task line as `{ path, name }`, in line order.
function taskAgentLineLinks(line, folder) {
  const text = String(line || "");
  const prefix = `${folder}/`;
  const links = [];
  // Cheap, and false for almost every task line.
  if (!text.includes(prefix)) return links;
  const masked = agentLinkStripMaskCode(text);
  for (let open = masked.indexOf("[["); open !== -1;) {
    const close = masked.indexOf("]]", open + 2);
    if (close === -1) break;
    const inner = text.slice(open + 2, close);
    const target = agentLinkStripTarget(inner);
    if (text[open - 1] !== "!" && target.startsWith(prefix)) {
      const pipe = inner.indexOf("|");
      const alias = pipe === -1 ? "" : inner.slice(pipe + 1).trim();
      const name = alias.startsWith(TASK_AGENT_ID_GLYPH) ? alias.slice(TASK_AGENT_ID_GLYPH.length).trim() : alias;
      links.push({ path: taskAgentWithoutExtension(target), name });
    }
    open = masked.indexOf("[[", close + 2);
  }
  return links;
}

function taskAgentScalar(frontmatter, key) {
  const value = frontmatter[key];
  if (typeof value === "string") return value.trim();
  return Number.isInteger(value) ? String(value) : "";
}

// What one agent note's frontmatter says about the task it works on.
function taskAgentNoteFact(path, frontmatter) {
  const link = /^\[\[([^|]*?)#\^([^|]*?)(?:\|.*)?\]\]$/.exec(taskAgentScalar(frontmatter, "task"));
  const note = link ? taskAgentWithoutExtension(link[1].trim()) : "";
  const blockId = link ? link[2].trim() : "";
  const since = taskAgentScalar(frontmatter, "state_since");
  const instant = /^\d{4}-\d\d-\d\d[Tt ]\d\d:\d\d:\d\d(?:\.\d+)?(?:[Zz]|[+-]\d\d:\d\d)$/.test(since)
    ? Date.parse(since)
    : NaN;
  return {
    path,
    agent: taskAgentScalar(frontmatter, "agent"),
    bead: taskAgentScalar(frontmatter, "bead"),
    forBead: taskAgentScalar(frontmatter, "for_bead"),
    task: note && blockId ? { note, blockId } : null,
    since: Number.isNaN(instant) ? null : instant,
  };
}

function compareTaskAgentFacts(left, right) {
  if (left.since !== right.since) {
    if (left.since === null) return 1;
    if (right.since === null) return -1;
    return right.since - left.since;
  }
  return left.path < right.path ? -1 : left.path > right.path ? 1 : 0;
}

// The configured `agents.folder`. A config bob would refuse means the default.
function taskAgentFolder(options = {}) {
  try {
    const snapshot = sharedConfigSnapshot(options);
    const agents = snapshot && snapshot.status === "ok" && snapshot.parsed && snapshot.parsed.agents;
    const folder = agents && typeof agents.folder === "string" ? agents.folder.trim().replace(/\/+$/, "") : "";
    return folder || AGENT_LINK_STRIP_DEFAULT_FOLDER;
  } catch (_error) {
    return AGENT_LINK_STRIP_DEFAULT_FOLDER;
  }
}

// ---- Index ----

// Every agent note's facts from Obsidian's metadata cache. A picker calls
// `refresh` as it opens; `attach` keeps the facts current after that, and
// `subscribe` tells an open picker when a task's IDs may have changed.
class TaskAgentIdIndex {
  constructor(app, readFolder = taskAgentFolder) {
    this.app = app || null;
    this.readFolder = readFolder;
    this.folder = AGENT_LINK_STRIP_DEFAULT_FOLDER;
    // Agent note path without `.md` -> fact.
    this.facts = new Map();
    this.byBlockId = null;
    this.bareNames = null;
    this.subscribers = new Set();
    this.attached = false;
  }

  // `<folder>/<YYYY>/<stem>.md`, as `bob agents` files its notes.
  isAgentNote(path) {
    const prefix = `${this.folder}/`;
    return typeof path === "string" && path.startsWith(prefix) &&
      /^\d{4}\/[^/.][^/]*\.md$/.test(path.slice(prefix.length));
  }

  markdownFiles() {
    try {
      return this.app.vault.getMarkdownFiles() || [];
    } catch (_error) {
      return [];
    }
  }

  readFact(file, cache) {
    let known = cache || null;
    try {
      if (!known) known = this.app.metadataCache.getFileCache(file);
      const frontmatter = known && known.frontmatter;
      return frontmatter && typeof frontmatter === "object"
        ? taskAgentNoteFact(taskAgentWithoutExtension(file.path), frontmatter)
        : null;
    } catch (_error) {
      // A note nobody can read only costs its own facts.
      return null;
    }
  }

  refresh() {
    try {
      this.folder = this.readFolder() || AGENT_LINK_STRIP_DEFAULT_FOLDER;
    } catch (_error) {
      this.folder = AGENT_LINK_STRIP_DEFAULT_FOLDER;
    }
    this.facts = new Map();
    this.byBlockId = null;
    this.bareNames = null;
    for (const file of this.markdownFiles()) {
      if (!file || !this.isAgentNote(file.path)) continue;
      const fact = this.readFact(file, null);
      if (fact) this.facts.set(fact.path, fact);
    }
    return this;
  }

  // Set or drop one note's fact. True when that changed anything.
  store(path, fact) {
    const key = taskAgentWithoutExtension(path);
    const before = this.facts.get(key) || null;
    if (JSON.stringify(before) === JSON.stringify(fact)) return false;
    if (fact) this.facts.set(key, fact);
    else this.facts.delete(key);
    this.byBlockId = null;
    this.bareNames = null;
    return true;
  }

  factsForBlockId(blockId) {
    if (!this.byBlockId) {
      this.byBlockId = new Map();
      for (const fact of this.facts.values()) {
        if (!fact.task) continue;
        const named = this.byBlockId.get(fact.task.blockId);
        if (named) named.push(fact);
        else this.byBlockId.set(fact.task.blockId, [fact]);
      }
      for (const named of this.byBlockId.values()) named.sort(compareTaskAgentFacts);
    }
    return this.byBlockId.get(blockId) || [];
  }

  // Bare `task:` name in lowercase -> the vault notes that share it.
  bareNamedNotes() {
    if (!this.bareNames) {
      this.bareNames = new Map();
      for (const fact of this.facts.values()) {
        if (fact.task && !fact.task.note.includes("/")) this.bareNames.set(fact.task.note.toLowerCase(), []);
      }
      if (this.bareNames.size > 0) {
        for (const file of this.markdownFiles()) {
          const note = file && typeof file.path === "string" ? taskAgentWithoutExtension(file.path) : "";
          const paths = this.bareNames.get(taskAgentStem(note).toLowerCase());
          if (paths) paths.push(note);
        }
      }
    }
    return this.bareNames;
  }

  // A path names exactly that note. A bare name resolves as a vault link does,
  // and one that several notes share names none of them.
  namesNote(target, note) {
    if (target === note) return true;
    const name = target.toLowerCase();
    if (target.includes("/") || name !== taskAgentStem(note).toLowerCase()) return false;
    const paths = this.bareNamedNotes().get(name) || [];
    return paths.length === 1 && paths[0] === note;
  }

  // One task's agent IDs, best first, without repeats that differ only in case.
  agentIdsForTask({ path, blockId, rawLine } = {}) {
    const ids = [];
    try {
      const links = taskAgentLineLinks(rawLine, this.folder);
      const named = blockId ? this.factsForBlockId(blockId) : [];
      if (links.length === 0 && named.length === 0) return ids;
      const seen = new Set();
      const push = (id) => {
        const key = id ? id.toLowerCase() : "";
        if (!key || seen.has(key)) return;
        seen.add(key);
        ids.push(id);
      };
      for (const link of links) {
        const fact = this.facts.get(link.path);
        push(fact && fact.bead);
        push(link.name);
        push(taskAgentStem(link.path));
        push(fact && fact.forBead);
      }
      const note = taskAgentWithoutExtension(String(path || ""));
      for (const fact of named) {
        if (!this.namesNote(fact.task.note, note)) continue;
        push(fact.bead);
        push(fact.agent);
        push(taskAgentStem(fact.path));
        push(fact.forBead);
      }
    } catch (_error) {
      return ids;
    }
    return ids;
  }

  // A task title as a search reads it: without the agent links.
  searchText(text) {
    return stripAgentLinks(text, this.folder);
  }

  subscribe(listener) {
    if (typeof listener !== "function") return () => {};
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }

  emit() {
    for (const listener of [...this.subscribers]) {
      try {
        listener();
      } catch (_error) {
        // One picker's repaint must not stop another's.
      }
    }
  }

  onNoteChanged(file, cache) {
    if (file && this.isAgentNote(file.path) && this.store(file.path, this.readFact(file, cache))) this.emit();
  }

  // A note was created, renamed (`oldPath`), or deleted (`gone`). Any of these
  // can also change which note a bare `task:` name means.
  onNoteMoved(file, { oldPath = null, gone = false } = {}) {
    const path = file && typeof file.path === "string" ? file.path : "";
    const bare = this.bareNamedNotes();
    let changed = [path, oldPath].some((moved) =>
      typeof moved === "string" && bare.has(taskAgentStem(taskAgentWithoutExtension(moved)).toLowerCase()));
    if (changed) this.bareNames = null;
    if (oldPath && this.isAgentNote(oldPath)) changed = this.store(oldPath, null) || changed;
    if (this.isAgentNote(path)) changed = this.store(path, gone ? null : this.readFact(file, null)) || changed;
    if (changed) this.emit();
  }

  // Watch the vault for as long as `host` (the plugin) lives.
  attach(host) {
    if (this.attached || !host || typeof host.registerEvent !== "function") return this;
    this.attached = true;
    const watch = (source, name, handler) => {
      try {
        host.registerEvent(source.on(name, (...args) => {
          try {
            handler(...args);
          } catch (_error) {
            // The next open reads everything again.
          }
        }));
      } catch (_error) {
        // Without this event a picker is current as of its open.
      }
    };
    const { metadataCache, vault } = this.app || {};
    watch(metadataCache, "changed", (file, _data, cache) => this.onNoteChanged(file, cache));
    watch(vault, "create", (file) => this.onNoteMoved(file));
    watch(vault, "rename", (file, oldPath) => this.onNoteMoved(file, { oldPath }));
    watch(vault, "delete", (file) => this.onNoteMoved(file, { gone: true }));
    return this;
  }
}

// The plugin's one index, freshly read for a picker that is opening.
function openTaskAgentIdIndex(plugin) {
  if (!plugin) return new TaskAgentIdIndex(null);
  if (!plugin.taskAgentIdIndex) plugin.taskAgentIdIndex = new TaskAgentIdIndex(plugin.app);
  return plugin.taskAgentIdIndex.attach(plugin).refresh();
}
