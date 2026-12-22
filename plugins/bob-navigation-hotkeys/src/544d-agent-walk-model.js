// Agent-walk pure model: which task `]a` / `[a` and `]A` / `[A` land on.
// Navigation-only: reads the `api.agentWalk` queue, never writes. The queue
// is already in walk order: needs you, failed, review, newest first.
const AGENT_WALK_REQUIRED_API_VERSION = 1;
// The queue's groups in walk order. Each shape is the one its agent chip
// draws, so a group reads without its hue.
const AGENT_WALK_GROUPS = Object.freeze([
  Object.freeze({ key: "needs_you", label: "NEEDS YOU", shape: "?" }),
  Object.freeze({ key: "failed", label: "FAILED", shape: "✕" }),
  Object.freeze({ key: "review", label: "REVIEW", shape: "✓" }),
]);

function getAgentWalkApi(app) {
  try {
    const api = app.plugins.plugins["bob-ledger-tools"].api.agentWalk;
    return Number.isInteger(api.version) &&
      api.version >= AGENT_WALK_REQUIRED_API_VERSION &&
      typeof api.queue === "function"
      ? api
      : null;
  } catch (error) {
    return null;
  }
}

// The live queue, or null when Bob Ledger Tools offers none.
function readAgentWalkQueue(app) {
  try {
    const api = getAgentWalkApi(app);
    const queue = api ? api.queue() : null;
    if (!queue || typeof queue !== "object") return null;
    return queue.available === false || Array.isArray(queue.entries) ? queue : null;
  } catch (error) {
    return null;
  }
}

function agentWalkBareText(line) {
  return String(line || "").replace(BULLET_PROPERTY_TRAILING_BLOCK_ID_RE, "").trimEnd();
}

// Names every queued task twice: `id` is its note plus a block ID no other
// queued task there has (else ""), and `text` its note plus its line without
// that ID. Equal lines in one note also carry their ordinal and how many
// there were, so once a copy comes or goes the name matches nothing. A line
// number is never part of a name: an answered task's line can hold another.
function agentWalkNames(entries) {
  const count = (map, key) => map.set(key, (map.get(key) || 0) + 1).get(key);
  const ids = new Map();
  const texts = new Map();
  const keys = entries.map((entry) => {
    const id = entry.blockId ? `${entry.path}\0^${entry.blockId}` : "";
    const text = `${entry.path}\0${agentWalkBareText(entry.originalMarkdown)}`;
    if (id) count(ids, id);
    count(texts, text);
    return { id, text };
  });
  const seen = new Map();
  return keys.map(({ id, text }) => Object.freeze({
    id: id && ids.get(id) === 1 ? id : "",
    text: `${text}\0${count(seen, text)}/${texts.get(text)}`,
  }));
}

function agentWalkFindName(names, name) {
  if (!name) return -1;
  return names.findIndex((item) => (name.id ? item.id === name.id : item.text === name.text));
}

// The queued task under the cursor, or -1. Equal lines are told apart by
// line number, which is safe here only because the text already matched.
function agentWalkCursorIndex(entries, names, cursor) {
  if (!cursor || !cursor.path) return -1;
  const blockId = navTaskSettleLineBlockId(cursor.text);
  if (blockId) {
    const at = agentWalkFindName(names, { id: `${cursor.path}\0^${blockId}` });
    if (at >= 0) return at;
  }
  const text = agentWalkBareText(cursor.text);
  const hits = [];
  entries.forEach((entry, index) => {
    if (
      entry.path === cursor.path &&
      (!blockId || !entry.blockId || entry.blockId === blockId) &&
      agentWalkBareText(entry.originalMarkdown) === text
    ) {
      hits.push(index);
    }
  });
  if (hits.length < 2) return hits.length ? hits[0] : -1;
  const exact = hits.find((index) => entries[index].line === cursor.line);
  return exact === undefined ? -1 : exact;
}

// Recorded after each successful landing: the landed task, its group, the
// tasks around it in queue order, and where the cursor came to rest.
function buildAgentWalkAnchor(entries, index, todayText, cursor) {
  const names = agentWalkNames(entries);
  return Object.freeze({
    day: todayText,
    name: names[index],
    group: entries[index].group,
    before: Object.freeze(names.slice(0, index)),
    after: Object.freeze(names.slice(index + 1)),
    cursor: cursor ? Object.freeze({ ...cursor }) : null,
  });
}

// Whether the cursor is still where the landing left it. A shorter line that
// slides under it pulls the caret back to that line's end.
function agentWalkCursorStayed(landed, cursor) {
  if (!landed || !cursor || landed.path !== cursor.path || landed.line !== cursor.line) {
    return false;
  }
  return cursor.ch === landed.ch ||
    (cursor.ch < landed.ch && cursor.ch >= String(cursor.text || "").length - 1);
}

// Where a jump starts: `{ kind, index, wrapped }`.
// - `cursor`: the queued task under the cursor;
// - `landing`: the last task landed on today, still queued;
// - `gap`: that task left the queue, so `index` is its first surviving
//   neighbor in the jump's direction, and entering it is step one;
// - `cold`: none of these.
// `gap` beats `cursor` while the cursor has not moved since the landing:
// whatever slid under it is not a task Bryan chose.
function resolveAgentWalkOrigin(entries, options) {
  const names = agentWalkNames(entries);
  const anchor = reviewAnchorIsCurrentDay(options.anchor, options.todayText) ? options.anchor : null;
  const landed = anchor ? agentWalkFindName(names, anchor.name) : -1;
  const gone = Boolean(anchor) && landed < 0;
  if (!gone || !agentWalkCursorStayed(anchor.cursor, options.cursor)) {
    const index = agentWalkCursorIndex(entries, names, options.cursor);
    if (index >= 0) return { kind: "cursor", index, wrapped: false };
  }
  if (landed >= 0) return { kind: "landing", index: landed, wrapped: false };
  if (gone) {
    const forward = options.direction > 0;
    const ahead = forward ? anchor.after : [...anchor.before].reverse();
    const behind = forward ? anchor.before : [...anchor.after].reverse();
    for (const [side, wrapped] of [[ahead, false], [behind, true]]) {
      for (const name of side) {
        const index = agentWalkFindName(names, name);
        if (index >= 0) return { kind: "gap", index, wrapped };
      }
    }
  }
  return { kind: "cold", index: -1, wrapped: false };
}

function agentWalkGroupOrder(key) {
  const index = AGENT_WALK_GROUPS.findIndex((group) => group.key === key);
  return index < 0 ? AGENT_WALK_GROUPS.length : index;
}

// Plans one jump over a queue. `options` is `{ direction, repeat, groupJump,
// cursor, anchor, todayText }`. A step jump moves `repeat` tasks; a group
// jump moves `repeat` occupied groups and lands on the first task there.
// Both wrap. An origin the jump has yet to enter (`gap`, `cold`, or a group
// that emptied) spends step one entering it. Returns `{ kind: "empty" }` or
// `{ kind: "jump", entry, index, origin, wrapped, alreadyThere }`.
function planAgentWalkJump(queue, options = {}) {
  const entries = queue && Array.isArray(queue.entries) ? queue.entries : [];
  if (!entries.length) return Object.freeze({ kind: "empty" });
  const direction = options.direction < 0 ? -1 : 1;
  const repeat = normalizeVimRepeat(options.repeat);
  const origin = resolveAgentWalkOrigin(entries, { ...options, direction });

  // The stops, the stop the jump starts from, and whether it already stands
  // there (else it starts just outside and step one enters it).
  let stops = entries.map((_entry, index) => index);
  let start = origin.index;
  let entered = origin.kind === "cursor" || origin.kind === "landing";
  let wrapped = origin.wrapped;
  if (options.groupJump === true) {
    stops = stops.filter((index) => index === 0 || entries[index - 1].group !== entries[index].group);
    if (origin.kind !== "cold") {
      const group = origin.kind === "gap" ? options.anchor.group : entries[origin.index].group;
      const order = agentWalkGroupOrder(group);
      start = stops.findIndex((index) => entries[index].group === group);
      entered = start >= 0;
      wrapped = false;
      if (!entered) {
        const next = stops.findIndex((index) => agentWalkGroupOrder(entries[index].group) > order);
        start = (next < 0 ? stops.length : next) - (direction > 0 ? 0 : 1);
      }
    }
  }
  if (origin.kind === "cold") start = direction > 0 ? 0 : stops.length - 1;
  const raw = start + direction * (entered ? repeat : repeat - 1);
  const index = stops[((raw % stops.length) + stops.length) % stops.length];
  return Object.freeze({
    kind: "jump",
    entry: entries[index],
    index,
    origin: origin.kind,
    wrapped: wrapped || raw < 0 || raw >= stops.length,
    alreadyThere: origin.kind === "cursor" && index === origin.index,
  });
}

function agentWalkFolderOfLink(linkPath) {
  return String(linkPath || "").split("/").slice(0, -2).join("/");
}

// The column where "Open agent card" opens `entry`'s agent on this line: 0
// for the line's first agent link, else just inside the link. The queue's
// own column holds only for the text it was read from, so any other text is
// searched for the link again. -1 when the link is gone.
function agentWalkLinkColumn(line, entry) {
  if (line === entry.originalMarkdown) {
    return Number.isInteger(entry.linkCh) && entry.linkCh >= 0 ? entry.linkCh : 0;
  }
  const folder = agentWalkFolderOfLink(entry.linkPath);
  const masked = agentLinkStripMaskCode(line);
  let first = true;
  let column = -1;
  for (let open = masked.indexOf("[["); open >= 0; open = masked.indexOf("[[", open + 2)) {
    const close = masked.indexOf("]]", open + 2);
    if (close < 0) break;
    const target = agentLinkStripTarget(line.slice(open + 2, close)).replace(/\.md$/, "");
    if (line[open - 1] === "!" || agentWalkFolderOfLink(target) !== folder) continue;
    if (target === entry.linkPath) column = first ? 0 : open + 2;
    first = false;
  }
  return column;
}

// Finds a queued task in the note's current text without writing:
// `{ ok: true, line, ch }`, or stale once the task closed, moved away, or
// lost the link it was queued for.
function agentWalkResolveEntry(content, entry) {
  const stale = Object.freeze({ ok: false, reason: "stale" });
  try {
    const base = resolveReviewQueueLine(content, entry);
    if (!base || base.ok !== true) return stale;
    const line = splitMarkdownContent(String(content || "")).lines[base.line];
    const ch = isObsidianTaskLine(line) ? agentWalkLinkColumn(line, entry) : -1;
    return ch < 0 ? stale : Object.freeze({ ok: true, line: base.line, ch });
  } catch (error) {
    return stale;
  }
}
