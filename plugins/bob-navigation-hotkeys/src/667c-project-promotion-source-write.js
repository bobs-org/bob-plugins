// Promotion source-note write: identity-match the source task (generated
// BLOCKS / LINKED FROM drift is not an authored change), remove it, and apply
// that note's inbound-link rewrites in the same vault.process.

function projectPromotionIsGeneratedMirrorLine(line) {
  const kind = taskBlockClassifyChild(line, null);
  return Boolean(
    kind &&
      kind.type === "managed-link" &&
      (kind.link === "blocks" || kind.link === "linked-from"),
  );
}

function dropProjectPromotionGeneratedMirrorLines(blockLines) {
  const synthetic = Array.isArray(blockLines) ? blockLines.map(String) : [];
  if (synthetic.length === 0) {
    return Object.freeze([]);
  }
  const direct = [];
  for (let index = 1; index < synthetic.length; index += 1) {
    if (findNearestParentListItem(synthetic, index) === 0) {
      direct.push(index);
    }
  }
  const skipped = new Set();
  for (let at = 0; at < direct.length; at += 1) {
    const start = direct[at];
    const end = at + 1 < direct.length ? direct[at + 1] : synthetic.length;
    if (!projectPromotionIsGeneratedMirrorLine(synthetic[start])) {
      continue;
    }
    for (let index = start; index < end; index += 1) skipped.add(index);
  }
  const kept = [];
  for (let index = 0; index < synthetic.length; index += 1) {
    if (!skipped.has(index)) kept.push(synthetic[index]);
  }
  return Object.freeze(kept);
}

function findProjectPromotionSourceSubtree(content, sourceBlock) {
  const text = String(content || "");
  const { lines, lineEnding } = splitMarkdownContent(text);
  const parentLine =
    sourceBlock && Array.isArray(sourceBlock.lines)
      ? String(sourceBlock.lines[0] || "")
      : "";
  if (!parentLine) {
    return Object.freeze({
      found: false,
      lines,
      lineEnding,
      parentIndex: -1,
      endLineExclusive: -1,
      blockLines: Object.freeze([]),
    });
  }

  const startLine = Math.floor(
    numericOrDefault(sourceBlock && sourceBlock.startLine, Number.NaN),
  );
  let parentIndex = -1;
  if (
    Number.isFinite(startLine) &&
    startLine >= 0 &&
    startLine < lines.length &&
    lines[startLine] === parentLine
  ) {
    parentIndex = startLine;
  } else {
    const matches = [];
    for (let index = 0; index < lines.length; index += 1) {
      if (lines[index] === parentLine) matches.push(index);
    }
    if (matches.length === 1) {
      parentIndex = matches[0];
    }
  }
  if (parentIndex === -1) {
    return Object.freeze({
      found: false,
      lines,
      lineEnding,
      parentIndex: -1,
      endLineExclusive: -1,
      blockLines: Object.freeze([]),
    });
  }

  const childBlock = findCurrentBulletChildBlock(lines, parentIndex);
  const endLineExclusive = childBlock.endLineExclusive;
  return Object.freeze({
    found: true,
    lines,
    lineEnding,
    parentIndex,
    endLineExclusive,
    blockLines: Object.freeze(lines.slice(parentIndex, endLineExclusive)),
  });
}

function projectPromotionSourceBlockMatches(snapshotLines, currentLines) {
  const snapshot = dropProjectPromotionGeneratedMirrorLines(snapshotLines);
  const current = dropProjectPromotionGeneratedMirrorLines(currentLines);
  if (snapshot.length !== current.length) {
    return false;
  }
  for (let index = 0; index < snapshot.length; index += 1) {
    if (snapshot[index] !== current[index]) {
      return false;
    }
  }
  return true;
}

function removeProjectPromotionSourceTask(content, sourceBlock) {
  const text = String(content || "");
  const located = findProjectPromotionSourceSubtree(text, sourceBlock);
  if (!located.found) {
    return Object.freeze({ content: text, removed: false, removedText: "" });
  }
  const snapshotLines =
    sourceBlock && Array.isArray(sourceBlock.lines)
      ? sourceBlock.lines.map(String)
      : [];
  if (!projectPromotionSourceBlockMatches(snapshotLines, located.blockLines)) {
    return Object.freeze({ content: text, removed: false, removedText: "" });
  }
  const nextLines = located.lines
    .slice(0, located.parentIndex)
    .concat(located.lines.slice(located.endLineExclusive));
  return Object.freeze({
    content: nextLines.join(located.lineEnding),
    removed: true,
    removedText: located.blockLines.join(located.lineEnding),
  });
}

function splitProjectPromotionBacklinkRewrites(rewrites, sourcePath) {
  const normalized = normalizeVaultRelativePath(sourcePath);
  const sourceEntries = [];
  const otherRewrites = [];
  for (const rewrite of Array.isArray(rewrites) ? rewrites : []) {
    const path = normalizeVaultRelativePath(rewrite && rewrite.path);
    if (path && path === normalized) {
      sourceEntries.push(rewrite);
    } else {
      otherRewrites.push(rewrite);
    }
  }
  let sourceRewrite = null;
  if (sourceEntries.length === 1) {
    sourceRewrite = sourceEntries[0];
  } else if (sourceEntries.length > 1) {
    const originals = [];
    const seen = new Set();
    for (const entry of sourceEntries) {
      for (const original of Array.isArray(entry && entry.originals)
        ? entry.originals
        : []) {
        const text = String(original || "");
        if (!text || seen.has(text)) continue;
        seen.add(text);
        originals.push(text);
      }
    }
    sourceRewrite = Object.freeze({
      path: normalized,
      originals: Object.freeze(originals),
    });
  }
  return Object.freeze({
    sourceRewrite,
    otherRewrites: Object.freeze(otherRewrites),
  });
}

function applyProjectPromotionSourceLinkRewrites(
  content,
  rewrite,
  newBasename,
  blockId,
  options = {},
) {
  const text = String(content || "");
  const originals = rewrite && Array.isArray(rewrite.originals) ? rewrite.originals : [];
  if (originals.length === 0 || !String(newBasename || "").trim()) {
    return Object.freeze({
      content: text,
      updatedLinkCount: 0,
      failedLinkCount: 0,
    });
  }

  const planned = planLinkOriginalReplacements(rewrite, newBasename, blockId);
  const { replacements } = planned;
  let { failedLinkCount } = planned;

  const ignoreIn = String(options.ignoreOriginalsIn || "");
  const result = replaceLinkOriginalsInContent(text, replacements);
  const missing = result.missing.filter(
    (original) => !ignoreIn.includes(String(original || "")),
  );
  failedLinkCount += missing.length;
  return Object.freeze({
    content: result.content,
    updatedLinkCount: replacements.length - result.missing.length,
    failedLinkCount,
  });
}

function applyProjectPromotionSourceWrite(content, options = {}) {
  const text = String(content || "");
  const sourceBlock = options.sourceBlock;
  const remove = options.remove === true;
  let next = text;
  let removed = false;
  let removedText = "";
  if (remove) {
    const result = removeProjectPromotionSourceTask(next, sourceBlock);
    if (result.removed) {
      removed = true;
      removedText = result.removedText || "";
      next = result.content;
    }
  }
  const linkResult = applyProjectPromotionSourceLinkRewrites(
    next,
    options.rewrite,
    options.newBasename,
    options.blockId || "prj",
    { ignoreOriginalsIn: removed ? removedText : "" },
  );
  // The note's own links can be newer than the metadata cache.
  const repaired = removed && options.blockId instanceof Map
    ? rewriteTaskMoveBlockLinks(linkResult.content, {
      sourcePath: options.sourcePath,
      destinationPath: `${options.newBasename}.md`,
      currentPath: options.sourcePath,
      role: "source",
      movedBlockIds: new Set(options.blockId.keys()),
      renamedBlockIds: changedBlockIds(options.blockId),
    }).content
    : linkResult.content;
  return Object.freeze({
    content: repaired,
    removed: remove ? removed : false,
    updatedLinkCount: linkResult.updatedLinkCount,
    failedLinkCount: linkResult.failedLinkCount,
  });
}

// `args.targetIds` maps each moved ID to the one it has in the project.
async function writeProjectPromotionSourceNote(plugin, args = {}) {
  const sourcePath = normalizeVaultRelativePath(args.sourcePath);
  const split = splitProjectPromotionBacklinkRewrites(args.remaining, sourcePath);
  const newBasename = args.createdBasename;
  const blockId = args.targetIds;
  let updatedLinkCount = 0;

  if (split.otherRewrites.length > 0) {
    const rewriteResult = await plugin.applyBlockIdLinkRewrites(
      split.otherRewrites,
      newBasename,
      blockId,
    );
    updatedLinkCount += rewriteResult.updatedLinkCount;
    if (rewriteResult.failed && args.projectIsBlocked !== true) {
      try {
        await plugin.app.vault.process(args.sourceFile, (content) => {
          return applyProjectPromotionSourceWrite(content, {
            sourceBlock: args.sourceBlock,
            rewrite: split.sourceRewrite,
            newBasename,
            blockId,
            remove: false,
          }).content;
        });
      } catch (_error) {
        // The existing failed-rewrite notice still fires.
      }
      return Object.freeze({
        removed: false,
        updatedLinkCount,
        failedLinkCount: rewriteResult.failedLinkCount,
        keptBecauseRewritesFailed: true,
        errorNotice: null,
      });
    }
  }

  let removed = false;
  let failedLinkCount = 0;
  try {
    await plugin.app.vault.process(args.sourceFile, (content) => {
      const result = applyProjectPromotionSourceWrite(content, {
        sourcePath,
        sourceBlock: args.sourceBlock,
        rewrite: split.sourceRewrite,
        newBasename,
        blockId,
        remove: true,
      });
      removed = result.removed;
      updatedLinkCount += result.updatedLinkCount;
      failedLinkCount = result.failedLinkCount;
      return result.content;
    });
  } catch (_error) {
    return Object.freeze({
      removed: false,
      updatedLinkCount,
      failedLinkCount,
      keptBecauseRewritesFailed: false,
      errorNotice: "Created project, but could not remove the source task",
    });
  }
  return Object.freeze({
    removed,
    updatedLinkCount,
    failedLinkCount,
    keptBecauseRewritesFailed: false,
    errorNotice: null,
  });
}
