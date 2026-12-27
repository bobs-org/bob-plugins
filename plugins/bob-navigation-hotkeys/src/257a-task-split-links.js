// Links and dependency IDs that follow rows a split carries into another
// note. Mirrors the relocation pass of bob-cli `src/native/task_split/plan.rs`.

// `sourceAfter` is the owner's note without the moved rows, and `finalIds`
// maps each moved row's ID to the one it has in the destination. Returns the
// IDs that left the note, and `repair`, which fixes one text by its role:
// `moved` rows, or the `source`, `destination`, or an `external` note at
// `currentPath`.
function taskSplitReferenceRepair(options) {
  const { source, sourceAfter, ownerPath, destinationPath, finalIds, notePaths } = options;
  const sourceIds = new Set(blockIdsLiveRows(source).map((row) => row.id));
  const stayedIds = new Set(blockIdsLiveRows(sourceAfter).map((row) => row.id));
  const relocated = [...finalIds.keys()].filter((id) => sourceIds.has(id) && !stayedIds.has(id));
  const idReplacements = new Map();
  for (const id of relocated) {
    const before = tryDependencyId(ownerPath, id);
    const after = tryDependencyId(destinationPath, finalIds.get(id));
    if (before && after) idReplacements.set(before, after);
  }
  const linkOptions = {
    sourcePath: ownerPath,
    destinationPath,
    movedBlockIds: new Set(relocated),
    sourceBlockIds: stayedIds,
    renamedBlockIds: changedBlockIds(finalIds),
    linksToSource: blockIdLinkMatcher(ownerPath, notePaths),
    idReplacements,
  };
  const repair = (text, role, currentPath) => {
    const repaired = rewriteTaskMoveReferences(text, { ...linkOptions, role, currentPath }).content;
    return role === "moved" ? taskSplitMovedDependencyIds(repaired, idReplacements) : repaired;
  };
  return { relocated, repair };
}

// A nested task moves with its own `[id::]`, which spells its note and ID.
function taskSplitMovedDependencyIds(text, idReplacements) {
  if (idReplacements.size === 0 || !text.includes("[id::")) return text;
  const fenced = taskMarkdownIndex(blockIdsLines(text), null).fenced;
  return taskSplitLines(text).map((raw, index) => {
    if (fenced.has(index)) return raw;
    const [line, ending] = taskSplitSplitEnding(raw);
    const field = parseBulletPropertyFields(line).find((entry) => entry.key === "id");
    const next = field && idReplacements.get(normalizeBulletPropertyValue(field.value));
    return next ? `${upsertBulletProperty(line, "id", next).line}${ending}` : raw;
  }).join("");
}
