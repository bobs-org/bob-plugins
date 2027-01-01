// Whose tasks an idea note holds, shared verbatim
// (scripts/test-idea-notes-twin.cjs). Mirrors bob-cli src/native/idea_notes/
// and its vectors; the contract is bob-cli docs/idea-notes.md. Needs no other
// fragment.
//
// An idea note is the second note of an area or project and holds the owner's
// parked tasks. Reading follows the idea note's own `type` and `parent:`. Going
// from the owner to its idea note follows the owner's `idea_note:` key and
// never scans the vault.
//
// `notes` is a Map or object of path to text, `factsOf` is a function from path
// to that note's facts, and `paths` is an IdeaNotePaths of every note path of
// the vault, or as many as the caller knows.

const IDEA_NOTE_NO_FACTS = Object.freeze({ isIdeaNote: false, isOwner: false, parent: null, ideaNote: null });

function ideaNoteScalar(value) {
  const text = String(value == null ? "" : value).trim();
  const quote = text[0];
  return text.length >= 2 && (quote === '"' || quote === "'") && text.endsWith(quote)
    ? text.slice(1, -1)
    : text;
}

// The closed frontmatter's lines, or null.
function ideaNoteFrontmatterLines(text) {
  const source = String(text == null ? "" : text).replace(/^\uFEFF/, "");
  if (!/^---\r?\n/.test(source)) return null;
  const close = /\n---\r?(?:\n|$)/.exec(source);
  return close ? source.slice(0, close.index).split(/\r?\n/).slice(1) : null;
}

// The one link a value holds, without its alias and heading, or null.
function ideaNoteLinkTarget(value) {
  const text = ideaNoteScalar(value);
  if (!text.startsWith("[[") || !text.endsWith("]]") || text.length < 4) return null;
  const inside = text.slice(2, -2);
  if (inside.includes("[[") || inside.includes("]]")) return null;
  return inside.split("|")[0].split("#")[0].trim() || null;
}

function ideaNoteTypeName(value) {
  const text = ideaNoteScalar(value).trim();
  return text.startsWith("[[") && text.endsWith("]]") && text.length >= 4
    ? text.slice(2, -2)
    : text.replace(/^[[\]"']+|[[\]"']+$/g, "");
}

function ideaNoteTopLevelValue(lines, key) {
  const line = lines.find((entry) => entry.startsWith(`${key}:`));
  return line === undefined ? null : line.slice(key.length + 1).trim();
}

function ideaNoteTypeNames(lines) {
  const at = lines.findIndex((line) => line.startsWith("type:"));
  if (at === -1) return [];
  const value = lines[at].slice("type:".length).trim();
  let items = [value];
  if (value.startsWith("[")) {
    items = value.replace(/^\[/, "").replace(/\]$/, "").split(",");
  } else if (!value) {
    items = [];
    for (const line of lines.slice(at + 1)) {
      const item = line.trim();
      if (!item) continue;
      if (item !== "-" && !item.startsWith("- ")) break;
      items.push(item.slice(1));
    }
  }
  return items.map(ideaNoteTypeName).filter(Boolean);
}

// What one note says about its pair. `parent` and `ideaNote` are link targets
// that still need resolving.
function ideaNoteFacts(text) {
  const lines = ideaNoteFrontmatterLines(text);
  if (!lines) return IDEA_NOTE_NO_FACTS;
  return ideaNoteFactsFrom(
    ideaNoteTypeNames(lines),
    ideaNoteTopLevelValue(lines, "parent"),
    ideaNoteTopLevelValue(lines, "idea_note"),
  );
}

function ideaNoteFactsFrom(types, parent, key) {
  const isIdeaNote = types.length === 1 && types[0] === "idea_note";
  const isOwner = !types.includes("album") && (types.includes("area") || types.includes("project"));
  return Object.freeze({
    isIdeaNote,
    isOwner,
    parent: isIdeaNote ? ideaNoteLinkTarget(parent) : null,
    ideaNote: isOwner ? ideaNoteLinkTarget(key) : null,
  });
}

// The same facts from Obsidian's parsed frontmatter, where a bare `[[x]]` is a
// list inside a list.
function ideaNoteFactsOfFrontmatter(frontmatter) {
  const properties = frontmatter && typeof frontmatter === "object" ? frontmatter : {};
  const isBareLink = (value) => Array.isArray(value) && value.length === 1 &&
    Array.isArray(value[0]) && value[0].length === 1 && typeof value[0][0] === "string";
  const scalar = (value) => isBareLink(value) ? `[[${value[0][0]}]]` : typeof value === "string" ? value : null;
  const listed = (value) => Array.isArray(value) && !isBareLink(value) ? value.map(scalar) : [scalar(value)];
  return ideaNoteFactsFrom(
    listed(properties.type).map(ideaNoteTypeName).filter(Boolean),
    scalar(properties.parent),
    scalar(properties.idea_note),
  );
}

// A cheap test that skips almost every note: no pair without this name in the
// frontmatter.
function ideaNoteIsMentioned(text) {
  const source = String(text == null ? "" : text);
  if (!source.startsWith("---") && !source.startsWith("\uFEFF---")) return false;
  const close = source.indexOf("\n---");
  return close !== -1 && source.slice(0, close).includes("idea_note");
}

// The note path a link target spells out, or null when it can name no note.
function ideaNoteTargetPath(target) {
  const text = String(target || "").trim();
  if (!text || text.startsWith("/")) return null;
  const parts = text.split("/");
  if (parts.includes(".") || parts.includes("..")) return null;
  return /\.md$/i.test(text) ? text : `${text}.md`;
}

// Resolve link targets the way Bob's note index does: an exact path, then a
// file name only one note has.
class IdeaNotePaths {
  constructor(paths = []) {
    this.paths = new Set();
    for (const path of paths) if (path) this.paths.add(String(path));
    this.byName = null;
  }

  add(path) {
    if (!path || this.paths.has(String(path))) return;
    this.paths.add(String(path));
    this.byName = null;
  }

  named(name) {
    if (!this.byName) {
      this.byName = new Map();
      for (const path of this.paths) {
        const key = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
        const same = this.byName.get(key);
        if (same) same.push(path);
        else this.byName.set(key, [path]);
      }
      // A track answers to its whole path only.
      for (const [key, same] of this.byName) {
        this.byName.set(key, same.filter((path) => !this.isTrack(path)));
      }
    }
    return this.byName.get(name.toLowerCase()) || [];
  }

  isTrack(path) {
    const match = /^([^/]+)\/tracks\//.exec(path);
    return Boolean(match) && this.paths.has(`${match[1]}.md`);
  }

  resolve(target) {
    const path = ideaNoteTargetPath(target);
    if (!path || this.paths.has(path)) return path;
    const named = this.named(path.slice(path.lastIndexOf("/") + 1));
    return named.length === 1 ? named[0] : null;
  }
}

// The area or project that owns the idea note at `path`, or null.
function ideaNoteOwnerOf(path, factsOf, paths) {
  const { parent } = factsOf(path);
  const owner = parent ? paths.resolve(parent) : null;
  return owner && owner !== path && factsOf(owner).isOwner ? owner : null;
}

// The idea note that the area or project at `path` names, or null.
function ideaNoteNamedBy(path, factsOf, paths) {
  const key = factsOf(path).ideaNote;
  const ideaNote = key ? paths.resolve(key) : null;
  return ideaNote && ideaNoteOwnerOf(ideaNote, factsOf, paths) === path ? ideaNote : null;
}

// The other note of the pair, whichever side `path` is, or null.
function ideaNotePartner(path, factsOf, paths) {
  return ideaNoteOwnerOf(path, factsOf, paths) || ideaNoteNamedBy(path, factsOf, paths);
}

// Every held idea note with its owner, as a Map. An owner that is not held is
// not found, so load partners first.
function ideaNoteOwnersAmong(notes, paths = []) {
  const held = notes instanceof Map ? [...notes.keys()] : Object.keys(notes || {});
  const read = (path) => notes instanceof Map ? notes.get(path) : notes[path];
  const factsOf = (path) => ideaNoteFacts(read(path));
  const owners = new Map();
  let known = null;
  for (const path of held) {
    if (!ideaNoteIsMentioned(read(path))) continue;
    known = known || new IdeaNotePaths([...held, ...paths]);
    const owner = ideaNoteOwnerOf(path, factsOf, known);
    if (owner) owners.set(path, owner);
  }
  return owners;
}

// Add the missing half of each pair in the Map `notes`. `listPaths` and `load`
// run only when a held note names a partner, so a vault without pairs pays
// nothing.
async function loadIdeaNotePartners(notes, listPaths, load) {
  const queue = [...notes.keys()];
  let known = null;
  while (queue.length > 0) {
    const text = notes.get(queue.shift());
    if (!ideaNoteIsMentioned(text)) continue;
    const facts = ideaNoteFacts(text);
    const target = facts.parent || facts.ideaNote;
    if (!target) continue;
    known = known || new IdeaNotePaths([...notes.keys(), ...(listPaths() || [])]);
    const partner = known.resolve(target);
    if (!partner || notes.has(partner)) continue;
    const partnerText = await load(partner);
    if (typeof partnerText !== "string") continue;
    notes.set(partner, partnerText);
    queue.push(partner);
  }
  return notes;
}

// The vault's own index answers the same questions without reading a note. A
// plugin hands its app over once, in `onload`.
let ideaNoteApp = null;

function setIdeaNoteApp(app) {
  ideaNoteApp = app || null;
}

function ideaNoteFileCache(path) {
  try {
    const file = ideaNoteApp.vault.getAbstractFileByPath(path);
    return file ? ideaNoteApp.metadataCache.getFileCache(file) : null;
  } catch (_error) {
    return null;
  }
}

function ideaNoteCachedFacts(path) {
  const cache = ideaNoteFileCache(path);
  return ideaNoteFactsOfFrontmatter(cache && cache.frontmatter);
}

// An IdeaNotePaths of the whole vault, for one lookup. A link almost always
// spells the path out, so the vault is listed only when it does not.
function ideaNoteVaultPaths() {
  const { vault } = ideaNoteApp;
  return {
    resolve(target) {
      const path = ideaNoteTargetPath(target);
      if (!path || vault.getAbstractFileByPath(path)) return path;
      return new IdeaNotePaths(vault.getMarkdownFiles().map((file) => file.path)).resolve(target);
    },
  };
}

function ideaNoteInVault(path, find) {
  if (!ideaNoteApp || !path) return null;
  const facts = ideaNoteCachedFacts(path);
  if (!facts.parent && !facts.ideaNote) return null;
  try {
    return find(path, ideaNoteCachedFacts, ideaNoteVaultPaths());
  } catch (_error) {
    return null;
  }
}

// The other note of the pair `path` belongs to, or null.
function ideaNotePartnerPath(path) {
  return ideaNoteInVault(path, ideaNotePartner);
}

// What lists and notices call the idea note at `path`, such as `sase › ideas`,
// or null for any other note. Links still use the note's own name.
function ideaNoteLabel(path) {
  const owner = ideaNoteInVault(path, ideaNoteOwnerOf);
  return owner ? `${owner.slice(owner.lastIndexOf("/") + 1).replace(/\.md$/i, "")} › ideas` : null;
}

// The other note of the pair `path` belongs to and the block IDs that note
// uses, in lower case, or null. A new ID must be free in both notes, so that
// `[[owner#^id]]` keeps meaning one task.
function ideaNotePartnerIds(path) {
  const partner = ideaNotePartnerPath(path);
  if (!partner) return null;
  const cache = ideaNoteFileCache(partner);
  return { path: partner, ids: new Set(Object.keys(cache && cache.blocks || {}).map((id) => id.toLowerCase())) };
}

// The owner of the idea note at `path`, or `path` itself for any other note.
// Settings for a note's tasks, such as `task_refresh`, are read from here.
function ideaNoteHome(path) {
  return ideaNoteInVault(path, ideaNoteOwnerOf) || path;
}

// Only the IDs, for writers that take a list of reserved ones.
function ideaNoteReservedIds(path) {
  const partner = ideaNotePartnerIds(path);
  return partner ? [...partner.ids] : [];
}

// The partner note that already uses `id`, or null.
function ideaNoteIdClash(path, id) {
  const partner = ideaNotePartnerIds(path);
  return partner && partner.ids.has(String(id || "").toLowerCase()) ? partner.path : null;
}
