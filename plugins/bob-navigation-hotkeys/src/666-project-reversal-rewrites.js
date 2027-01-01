// The rows a reversal puts into the parent note. A nested ID the parent
// already uses gets a number suffix, and links inside the rows are repaired.
// `finalIds` maps each ID that leaves the project to the one it has in the
// parent; `^prj` becomes the restored task's ID.
function placeProjectReversalRows(parentContent, restoredLines, blockId, { projectPath, parentPath }) {
  const inUse = BlockIdsInUse.inNote(parentContent);
  for (const id of ideaNoteReservedIds(parentPath)) inUse.claim(id);
  if (blockId) inUse.claim(blockId);
  const [taskLine, ...childLines] = restoredLines;
  const { blocks, finalIds, renames } = renameIncomingBlockIds([childLines], inUse);
  if (blockId) finalIds.set("prj", blockId);
  const lines = rewriteTaskMoveBlockLinks([taskLine, ...blocks[0]].join("\n"), {
    sourcePath: projectPath,
    destinationPath: parentPath,
    currentPath: projectPath,
    role: "moved",
    movedBlockIds: new Set(finalIds.keys()),
    renamedBlockIds: changedBlockIds(finalIds),
  }).content.split("\n");
  return { lines, finalIds, renames };
}

// Post-write link rewrite application for project reversal (§13.10).
// Rewrites are planned in memory and the parent is written first; each
// rewrite that throws or finds changed content then counts its planned
// links as failed, so the caller keeps the project note and reports it
// instead of counting the links as updated.
function countPlannedRewriteLinksByPath(blockRewrites, parentPath) {
  const counts = new Map();
  for (const rewrite of Array.isArray(blockRewrites) ? blockRewrites : []) {
    const rewritePath = normalizeVaultRelativePath(rewrite && rewrite.path);
    if (!rewritePath || rewritePath === parentPath) {
      continue;
    }
    const originals = Array.isArray(rewrite && rewrite.originals)
      ? rewrite.originals
      : [];
    counts.set(
      rewritePath,
      (counts.get(rewritePath) || 0) + (originals.length || 1),
    );
  }
  return counts;
}

async function applyPlannedBlockIdLinkRewrites(args = {}) {
  const vault = args.vault;
  const isMarkdownFile =
    typeof args.isMarkdownFile === "function" ? args.isMarkdownFile : null;
  const changes = Array.isArray(args.changes) ? args.changes : [];
  const parentPath = args.parentPath;
  const plannedLinksByPath =
    args.plannedLinksByPath instanceof Map
      ? args.plannedLinksByPath
      : new Map();
  let failedLinkCount = 0;
  const failedPaths = new Set();
  const recordFailure = (path) => {
    failedLinkCount += plannedLinksByPath.get(path) || 1;
    failedPaths.add(path);
  };
  for (const change of changes) {
    if (!change || change.path === parentPath) {
      continue;
    }
    const file =
      vault && typeof vault.getAbstractFileByPath === "function"
        ? vault.getAbstractFileByPath(change.path)
        : null;
    if (!isMarkdownFile || !isMarkdownFile(file)) {
      recordFailure(change.path);
      continue;
    }
    let applied = false;
    try {
      await vault.process(file, (current) => {
        if (current !== change.before) {
          return current;
        }
        applied = true;
        return change.after;
      });
    } catch (_error) {
      applied = false;
    }
    if (!applied) {
      recordFailure(change.path);
    }
  }
  return Object.freeze({ failedLinkCount, failedPaths });
}
