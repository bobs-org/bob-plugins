// Block IDs on rows that Bob carries from one note into another, for the
// split, project promotion, and project reversal. Mirrors the rename rules of
// bob-cli `src/native/task_move/transplant.rs`.

function replaceTrailingBlockId(line, id) {
  const text = String(line || "");
  const old = blockIdsTrailing(text);
  if (old === null) return text;
  const start = text.lastIndexOf("^") + 1;
  return `${text.slice(0, start)}${id}${text.slice(start + old.length)}`;
}

// Give each row of `blocks` whose ID `inUse` already has the next free number
// suffix. `blocks` are arrays of lines. An ID that is free keeps its name, and
// no renamed row takes it. Returns the rows, the renames in row order, and the
// final ID of every row by its old one.
function renameIncomingBlockIds(blocks, inUse) {
  const used = inUse.clone();
  const rows = blocks.map((lines) => blockIdsLiveRows(lines.map((line) => line.replace(/\r?\n$/, ""))));
  const reserved = new BlockIdsInUse(rows.flat().map((row) => row.id).filter((id) => !used.has(id)));
  const renames = [];
  const finalIds = new Map();
  const nextFree = (id) => {
    for (let number = 1; ; number += 1) {
      const candidate = `${id}-${number}`;
      if (!used.has(candidate) && !reserved.has(candidate)) return candidate;
    }
  };
  const renamed = blocks.map((lines, block) => {
    const next = lines.slice();
    for (const { id, line } of rows[block]) {
      const finalId = used.has(id) ? nextFree(id) : id;
      used.claim(finalId);
      finalIds.set(id, finalId);
      if (finalId === id) continue;
      renames.push({ old_block_id: id, new_block_id: finalId });
      next[line] = replaceTrailingBlockId(next[line], finalId);
    }
    return next;
  });
  return { blocks: renamed, renames, finalIds };
}

function changedBlockIds(finalIds) {
  return new Map([...finalIds].filter(([id, finalId]) => id !== finalId));
}

// ` · ^qa is now ^qa-1`, for the end of a notice.
function movedBlockIdRenameNotice(renames) {
  return renames.map((rename) => ` · ^${rename.old_block_id} is now ^${rename.new_block_id}`).join("");
}

// Why rows in `ranges` cannot move: another row of the note ends in the same
// ID, so nobody could say which of the two a link means afterwards.
function duplicateBlockIdRefusal(inUse, ranges) {
  for (const range of ranges) {
    const found = inUse.duplicateIn(range);
    if (!found) continue;
    const [first, second] = [found.row, found.other].sort((left, right) => left.line - right.line);
    const ids = first.id === second.id
      ? `both end in ^${first.id}`
      : `end in ^${first.id} and ^${second.id}, the same ID to Obsidian`;
    return `Lines ${first.line + 1} and ${second.line + 1} ${ids} — rename one first`;
  }
  return null;
}

// Does a link's note part name `sourcePath`? An exact path wins. Otherwise the
// file name decides, and only when one note has it: `notePaths` are the
// vault's notes. Mirrors bob-cli `NoteIndex::resolve`.
function blockIdLinkMatcher(sourcePath, notePaths) {
  const plain = (path) => normalizeVaultRelativePath(path).replace(MARKDOWN_EXTENSION_RE, "");
  const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  const source = plain(sourcePath);
  const paths = new Set([...notePaths].map(plain));
  paths.add(source);
  const namesakes = [...paths].filter((path) => nameOf(path) === nameOf(source));
  return (note) => {
    const target = plain(note);
    if (!target || !source) return false;
    if (paths.has(target)) return target === source;
    return nameOf(target) === nameOf(source) && namesakes.length === 1;
  };
}
