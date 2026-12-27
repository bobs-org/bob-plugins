// The one "is this block ID taken?" check for writers that carry rows between
// places, shared verbatim (scripts/test-block-ids-in-use-twin-copies.cjs).
// Mirrors bob-cli src/native/block_ids_in_use.rs. Needs only the task fences
// twin.
//
// An ID is in use when any live row of the note ends in it, ignoring case,
// because Obsidian opens `[[note#^QA]]` and `[[note#^qa]]` as one link.
// Frontmatter, code fences, and multiline comments are not live. A quoted row
// is, since a link opens it too. Line indexes are zero-based.

const BLOCK_IDS_TRAILING_RE = /(?:^|\p{White_Space})\^([A-Za-z0-9-]+)\p{White_Space}*$/u;
const BLOCK_IDS_COMMENTS = [["%%", "%%"], ["<!--", "-->"]];

function blockIdsFold(id) {
  return String(id == null ? "" : id).toLowerCase();
}

// The block ID `line` ends in, as spelled, or null.
function blockIdsTrailing(line) {
  const match = BLOCK_IDS_TRAILING_RE.exec(String(line == null ? "" : line));
  return match ? match[1] : null;
}

// The note's physical lines, without terminators.
function blockIdsLines(contents) {
  return Array.isArray(contents) ? contents : String(contents == null ? "" : contents).split(/\r?\n/);
}

// Lines whose text is never a link target: closed frontmatter, fences, and
// comments that span lines.
function blockIdsHiddenLines(lines) {
  const frontmatterEnd = taskFenceFrontmatterEnd(lines);
  const hidden = new Set(taskMarkdownIndex(lines, null).fenced);
  for (let i = 0; frontmatterEnd !== null && i <= frontmatterEnd; i += 1) hidden.add(i);
  const visible = lines.map((line, index) => hidden.has(index) ? "" : line);
  for (const [open, close] of BLOCK_IDS_COMMENTS) {
    let inside = false;
    visible.forEach((line, index) => {
      if (inside) {
        hidden.add(index);
        if (line.includes(close)) inside = false;
        return;
      }
      const start = line.indexOf(open);
      if (start < 0 || line.includes(close, start + open.length)) return;
      inside = true;
      hidden.add(index);
    });
  }
  return hidden;
}

// Each live line that ends in a block ID, with the ID as spelled.
function blockIdsLiveRows(contents) {
  const lines = blockIdsLines(contents);
  const rows = [];
  lines.forEach((line, index) => {
    const id = line.includes("^") ? blockIdsTrailing(line) : null;
    if (id !== null) rows.push({ id, line: index });
  });
  if (rows.length === 0) return rows;
  const hidden = blockIdsHiddenLines(lines);
  return rows.filter((row) => !hidden.has(row.line));
}

// Every block ID a note uses, folded to lower case, with its rows. An ID that
// is claimed before its row is written has no row yet.
class BlockIdsInUse {
  constructor(ids = []) {
    this.rowsById = new Map();
    for (const id of ids) this.claim(id);
  }

  static inNote(contents) {
    const inUse = new BlockIdsInUse();
    for (const { id, line } of blockIdsLiveRows(contents)) inUse.addRow(id, line);
    return inUse;
  }

  clone() {
    const copy = new BlockIdsInUse();
    for (const [folded, rows] of this.rowsById) copy.rowsById.set(folded, rows.slice());
    return copy;
  }

  // Record that the row at `line` ends in `id`.
  addRow(id, line) {
    this.claim(id);
    const rows = this.rowsById.get(blockIdsFold(id));
    if (rows.every((row) => row.line !== line)) rows.push({ id: String(id), line });
  }

  // Take `id` for a row that is not written yet.
  claim(id) {
    const folded = blockIdsFold(id);
    if (!this.rowsById.has(folded)) this.rowsById.set(folded, []);
  }

  has(id) {
    return this.rowsById.has(blockIdsFold(id));
  }

  // Every ID in use, in lower case, which is how Bob mints new ones.
  foldedIds() {
    return [...this.rowsById.keys()];
  }

  // The rows in `ranges`, each `{ start, end }` with `end` inclusive.
  rowsIn(ranges) {
    return [...this.rowsById.values()].flat()
      .filter((row) => ranges.some(({ start, end }) => row.line >= start && row.line <= end))
      .sort((left, right) => left.line - right.line);
  }

  // The first row from `start` to `end` whose ID another row of the note also
  // ends in, together with that other row.
  duplicateIn({ start, end }) {
    let first = null;
    for (const rows of this.rowsById.values()) {
      const row = rows.find((entry) => entry.line >= start && entry.line <= end);
      const other = row && rows.find((entry) => entry !== row);
      if (other && (!first || row.line < first.row.line)) first = { row, other };
    }
    return first;
  }
}
