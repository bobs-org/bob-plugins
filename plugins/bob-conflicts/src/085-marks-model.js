// What an affected note shows, as plain data: the banner over it and one ghost
// for each change that has a place in it. `105-marks.js` draws them.

const CONFLICTS_GHOST_LINES = 3;
const CONFLICTS_KINDS = { task: "task", edit: "edit", deletion: "edit", queue: "edit" };

const conflictsSince = (at, now) => conflictsWhen(at, now).replace(/^today /, "");

function conflictsBanner(items, now) {
  const counts = new Map();
  let files = 0;
  for (const { kind } of items) {
    const word = CONFLICTS_KINDS[kind] || "change";
    if (kind === "file") files += 1;
    else counts.set(word, (counts.get(word) || 0) + 1);
  }
  const parts = Array.from(counts, ([word, count]) => conflictsPlural(count, word));
  if (files) parts.push(files === 1 ? "another version of this note" : `${files} other versions of this note`);
  const what = conflictsJoin(parts);
  const newest = items.reduce((last, item) => (new Date(item.at) > new Date(last.at) ? item : last));
  return {
    id: items[0].id,
    text: items.every(({ cause }) => cause === "task_loss") ? `${what} went missing here`
      : `Sync set aside ${what}${files ? "" : " here"}`,
    when: conflictsSince(newest.at, now),
  };
}

// The lines that are not in the note. The card has the rest of the story.
function conflictsGhost(item, now) {
  const rows = (mark) => item.rows.filter((row) => row.mark === mark);
  const remark = item.change === "deletion" ? "The other side deleted this"
    : item.change === "move" ? `The other side moved this${item.setAsideWhere ? ` to ${item.setAsideWhere}` : ""}`
      : "";
  const lost = remark ? [] : rows("+").length ? rows("+") : rows("-");
  const shown = lost.slice(0, CONFLICTS_GHOST_LINES);
  return {
    id: item.id,
    line: item.line,
    revision: item.noteRevision,
    look: {
      id: item.id,
      rows: shown.map((row) => ({ mark: row.mark, pieces: conflictsPieces(row) })),
      remark: remark || (shown.length ? "" : item.title),
      more: lost.length - shown.length,
      tag: [
        item.insert ? item.parent && `under ${item.parent}` : item.label,
        [CONFLICTS_CAUSES[item.cause] || "set aside", conflictsSince(item.at, now)].filter(Boolean).join(" "),
      ].filter(Boolean).join(" · "),
    },
  };
}

// Null for a note that nothing was set aside in. Two equal keys look the same.
function conflictsNoteMarks(report, path, now) {
  const items = report && path ? report.items.filter((item) => item.path === path) : [];
  if (!items.length) return null;
  const banner = conflictsBanner(items, now);
  const ghosts = items.filter(({ line }) => line).map((item) => conflictsGhost(item, now));
  return { path, banner, ghosts, key: JSON.stringify([path, banner, ghosts]) };
}

// ------------------------------------------------------------------- places
//
// A place is the line a ghost hangs on: `from` is where that line starts, and
// the ghost is drawn above it, or under it when `under` is set. Bob names a
// line of the note as it was on disk. That line is only trusted in the very
// same text. From then on the place moves along with what is typed.

// `note_revision` in bob's report: the start of the SHA-256 of the note.
function conflictsRevision(text, length) {
  const { createHash } = conflictsOptionalModule("crypto") || {};
  return createHash ? createHash("sha256").update(text, "utf8").digest("hex").slice(0, length) : null;
}

// Obsidian draws the properties as a table, so nothing can hang between them.
// What belongs there goes right below.
function conflictsBelowProperties(doc, line) {
  if (doc.line(1).text !== "---") return line;
  for (let at = 2; at <= doc.lines; at += 1) {
    if (/^(?:---|\.\.\.)\s*$/.test(doc.line(at).text)) return line <= at ? at + 1 : line;
  }
  return line;
}

function conflictsSpot(doc, line) {
  const at = conflictsBelowProperties(doc, line);
  if (at <= doc.lines) return { from: doc.line(at).from, under: false };
  // Below the last line of a note that does not end in a line break.
  return at === doc.lines + 1 ? { from: doc.line(doc.lines).from, under: true } : null;
}

// `before` has the places from an older report, moved along since.
function conflictsPlaces(ghosts, doc, before = new Map()) {
  const places = new Map();
  let revision;
  for (const ghost of ghosts) {
    if (revision === undefined && ghost.revision) revision = conflictsRevision(doc.toString(), ghost.revision.length);
    const isSame = Boolean(ghost.revision) && ghost.revision === revision;
    const place = isSame ? conflictsSpot(doc, ghost.line) : before.get(ghost.id);
    if (place) places.set(ghost.id, place);
  }
  return places;
}

// Where a place is after an edit, or null when its line is gone. Then the next
// report has to say where the ghost belongs.
function conflictsMovedPlace(place, changes, before, after) {
  const { from, to } = before.lineAt(place.from);
  // An empty line is as long as its line break.
  const end = to > from ? to : Math.min(to + 1, before.length);
  let isGone = false;
  changes.iterChanges((start, stop, newStart, newStop) => {
    if (start <= from && stop >= end && (start < from || stop > end || newStart === newStop)) isGone = true;
  });
  if (isGone) return null;
  const start = changes.mapPos(from, -1);
  if (after.lineAt(start).from !== start) return null;
  // A line typed right above belongs over the ghost, not under it.
  return { ...place, from: after.lineAt(changes.mapPos(from, 1)).from };
}
