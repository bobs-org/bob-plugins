// Block IDs that follow a task into its new project note. Every row of the
// task's block that ends in an ID moves with it, so links to each of them
// must follow, not only links to the task.

// What the block at `sourceBlock` holds. `ownerId` is the task's own ID,
// which becomes `^prj`. `refusal` is set when a row's ID is on another row
// too, since nobody could say afterwards which of the two a link means.
function readProjectPromotionBlockIds(sourceContent, sourceBlock, ownerId) {
  const inUse = BlockIdsInUse.inNote(sourceContent);
  const block = { start: sourceBlock.startLine, end: sourceBlock.endLineExclusive - 1 };
  if (ownerId) inUse.addRow(ownerId, block.start);
  const moved = new Set(inUse.rowsIn([block]).map((row) => row.id));
  return {
    refusal: duplicateBlockIdRefusal(inUse, [block]),
    ownerId: ownerId || null,
    moved,
    staying: new Set(inUse.rowsIn([
      { start: 0, end: block.start - 1 },
      { start: block.end + 1, end: Infinity },
    ]).map((row) => row.id)),
  };
}

// The rows a promotion writes into `template`, ready to insert. An ID the
// template already uses gets a number suffix, and links inside the rows are
// repaired. `finalIds` maps each moved ID to the one it has in the project.
function placeProjectPromotionRows(template, seed, blockIds, { sourcePath, destinationPath }) {
  const inUse = BlockIdsInUse.inNote(template);
  inUse.claim("prj");
  const placed = renameIncomingBlockIds(
    [seed.taskLines, seed.managedLogLines, seed.managedLinkLines, ...seed.sections.map((section) => section.noteLines)],
    inUse,
  );
  const { finalIds, renames } = placed;
  if (blockIds.ownerId) finalIds.set(blockIds.ownerId, "prj");
  const repair = (lines) => lines.length === 0 ? [] : rewriteTaskMoveBlockLinks(lines.join("\n"), {
    sourcePath,
    destinationPath,
    currentPath: sourcePath,
    role: "moved",
    movedBlockIds: new Set(finalIds.keys()),
    renamedBlockIds: changedBlockIds(finalIds),
    sourceBlockIds: blockIds.staying,
  }).content.split("\n");
  const [taskLines, managedLogLines, managedLinkLines, ...noteLines] = placed.blocks.map(repair);
  return {
    description: repair([seed.description])[0],
    taskLines,
    managedLogLines,
    managedLinkLines,
    sections: seed.sections.map((section, index) => ({ ...section, noteLines: noteLines[index] })),
    finalIds,
    renames,
  };
}

// The moved IDs that `projectContent` has a row for. A drawer that became a
// heading, for example, has no row left to link to.
function projectPromotionLandedIds(projectContent, finalIds) {
  const landed = BlockIdsInUse.inNote(projectContent);
  return new Map([...finalIds].filter(([, finalId]) => finalId === "prj" || landed.has(finalId)));
}

// `rewrites` without the links whose row did not land.
function projectPromotionLandedRewrites(rewrites, landedIds) {
  return rewrites
    .map((rewrite) => ({
      ...rewrite,
      originals: rewrite.originals.filter((original) => landedIds.has(linkOriginalBlockId(original))),
    }))
    .filter((rewrite) => rewrite.originals.length > 0);
}
