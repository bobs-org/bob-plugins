// What the card says, as plain data. `100-card-view.js` draws it.

const CONFLICTS_CAUSES = { task_loss: "lost", clobber: "overwritten", queue: "held" };
const CONFLICTS_ROW_LIMIT = 300;

function conflictsPlace(item, now, isRemoved = false) {
  const when = conflictsWhen(item.at, now);
  const verb = isRemoved ? "removed" : CONFLICTS_CAUSES[item.cause] || "set aside";
  const kept = item.cause === "merge" && item.kept ? `${item.kept} copy kept` : "";
  return [
    [conflictsNoteName(item.path), item.where, item.parent].filter(Boolean).join(" › "),
    [verb, when, item.host && `on ${item.host}`].filter(Boolean).join(" "),
    kept,
  ].filter(Boolean).join(" · ");
}

function conflictsLinks({ linkedFrom }, now) {
  if (!linkedFrom.length) return "";
  const day = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const names = linkedFrom.map((path) => {
    const name = conflictsNoteName(path).split("/").pop();
    return name === day ? "today's Pomodoros" : name;
  });
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  if (more) shown.push(`${more} more`);
  const last = shown.pop();
  return `Still linked from ${shown.length ? `${shown.join(", ")} and ${last}` : last}`;
}

// Rows ready to draw. The line that a missing block belongs above says so.
function conflictsDrawnRows(rows, insert = false) {
  const drawn = rows.slice(0, CONFLICTS_ROW_LIMIT).map((row) => ({ mark: row.mark, pieces: conflictsPieces(row), note: "" }));
  if (insert) {
    const below = drawn.find((row, at) => row.mark === " " && at > 0 && drawn[at - 1].mark === "+");
    if (below) below.note = "goes above this";
  }
  return { rows: drawn, more: rows.length - drawn.length };
}

function conflictsLegend(item) {
  const marks = new Set(item.rows.map((row) => row.mark));
  if (item.change === "deletion") return "The other side deleted these lines";
  if (marks.has("-") && marks.has("+")) return "− in the note now   + set aside";
  if (marks.has("-")) return "− in the note now, not in the other version";
  if (marks.has("+") && item.change !== "missing") return "+ only in the version set aside";
  return "";
}

// The lines under the rows: where a move wanted to go, why there is less to
// choose from, and who still links here.
function conflictsRemarks(item, now) {
  return [
    item.setAsideWhere && `The other side moved it to ${item.setAsideWhere}`,
    !item.rows.length && item.change === "file" && "The whole file has two versions. e compares them.",
    !item.rows.length && item.change === "file_deletion" && "The other side deleted this file.",
    item.reason,
    conflictsLinks(item, now),
  ].filter(Boolean);
}

const CONFLICTS_FILE_ACTIONS = { create: "Creates", update: "Changes", delete: "Deletes" };

function conflictsPreviewFiles(files) {
  return files.map(({ path, action, rows }) => ({
    title: `${CONFLICTS_FILE_ACTIONS[action] || "Changes"} ${path}`,
    ...conflictsDrawnRows(rows),
    empty: rows.length ? "" : "Not a text file, so there are no lines to show.",
  }));
}

// The choice that leaves the note as it is.
function conflictsKeepChoice(item) {
  return item?.choices.find(({ key }) => key === "keep" || key === "dismiss") || null;
}

// The versions bob saved, for an item without two files to compare.
function conflictsEvidence(item) {
  const panes = [
    ["Before", item.before === item.setAside ? null : item.before], ["In the note now", item.current], ["Set aside", item.setAside],
  ].filter(([, text]) => text).map(([title, text]) => ({ title, text }));
  return { panes, inspect: item.inspect };
}

// Where to look in one version: `lines` from `line` (one-based), or null.
function conflictsFocus(text, block, line = null) {
  const lines = block ? block.replace(/\n+$/, "").split("\n").length : 1;
  if (line) return { line, lines };
  const at = block ? text.indexOf(block.trim()) : -1;
  return at < 0 ? null : { line: text.slice(0, at).split("\n").length, lines };
}
