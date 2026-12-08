// Fresh reads and guard rechecks after a mint-confirm prompt resolves.
// Kept separate because the writers already sit near the fragment size cap.
async function revalidateDependencyMintSnapshot(plugin, state) {
  const freshFiles = await readMintConfirmFreshFiles(plugin, state.preimages, state.editor, state.parentPath);
  if (!mintConfirmSnapshotMatches(state.preimages, freshFiles)) return { ok: false };
  const freshVaultFiles = plugin.readDependencyVaultFileList() || [...freshFiles.keys()];
  if (JSON.stringify(mintConfirmStableValue(freshVaultFiles)) !== JSON.stringify(mintConfirmStableValue(state.vaultFiles))) return { ok: false };
  const freshBlocksLinesEnabled = state.args.blocksLinesEnabled !== undefined ? state.args.blocksLinesEnabled === true : loadBlocksLinesEnabled();
  if (freshBlocksLinesEnabled !== state.blocksLinesEnabled) return { ok: false };
  const freshRegistry = state.args.registry || (await readTasksStatusRegistry(plugin.app));
  if (JSON.stringify(mintConfirmStableValue(freshRegistry)) !== JSON.stringify(mintConfirmStableValue(state.registry))) return { ok: false };
  const freshContent = String(freshFiles.get(state.parentPath) || "");
  const freshPreparedParent = applyTiePromptPreparations(freshContent, state.parentPath, state.taskIdPreparations);
  if (freshPreparedParent === null) return { ok: false };
  freshFiles.set(state.parentPath, freshPreparedParent);
  const freshResolveLinkpath = plugin.dependencyLinkpathResolver();
  const freshVaultContents = state.args.vaultContents !== undefined
    ? state.args.vaultContents
    : needsDependencyRecoverySnapshot(freshPreparedParent, state.parentLine, state.remove, state.mirrorTouch, state.add)
      ? await plugin.readDependencyRecoveryVaultContents(state.parentPath, freshPreparedParent)
      : null;
  if (JSON.stringify(mintConfirmStableValue(freshVaultContents)) !== JSON.stringify(mintConfirmStableValue(state.vaultContents))) return { ok: false };
  const freshSubtreePrep = await plugin.prepareSubtreeForDependencyPlan(
    state.parentPath,
    freshPreparedParent,
    { files: freshFiles, add: state.add, remove: state.remove, mirrorTouch: state.mirrorTouch, today: state.today },
  );
  if (JSON.stringify(mintConfirmStableValue(freshSubtreePrep && freshSubtreePrep.lanes || [])) !== JSON.stringify(mintConfirmStableValue(state.subtreePrep && state.subtreePrep.lanes || []))) return { ok: false };
  return {
    ok: true,
    ctx: {
      ...state,
      content: freshPreparedParent,
      files: freshFiles,
      vaultFiles: freshVaultFiles,
      resolveLinkpath: freshResolveLinkpath,
      blocksLinesEnabled: freshBlocksLinesEnabled,
      lanes: freshSubtreePrep && freshSubtreePrep.lanes.length > 0 ? freshSubtreePrep.lanes : null,
      registry: freshRegistry,
      vaultContents: freshVaultContents,
      markUnblockedLine: navFreshnessMarkUnblockedLine(typeof plugin.getFreshnessApi === "function" ? plugin.getFreshnessApi() : null),
      subtreePrep: freshSubtreePrep,
    },
  };
}

async function revalidateBlocksMintSnapshot(plugin, state) {
  const freshFiles = await readMintConfirmFreshFiles(plugin, state.preimages, null, "");
  if (!mintConfirmSnapshotMatches(state.preimages, freshFiles)) return { ok: false };
  const freshVaultFiles = plugin.readDependencyVaultFileList() || [...freshFiles.keys()];
  if (JSON.stringify(mintConfirmStableValue(freshVaultFiles)) !== JSON.stringify(mintConfirmStableValue(state.vaultFiles))) return { ok: false };
  const freshBlocksLinesEnabled = state.args.blocksLinesEnabled !== undefined ? state.args.blocksLinesEnabled === true : loadBlocksLinesEnabled();
  if (freshBlocksLinesEnabled !== state.blocksLinesEnabled) return { ok: false };
  const freshRegistry = state.args.registry || (await readTasksStatusRegistry(plugin.app));
  if (JSON.stringify(mintConfirmStableValue(freshRegistry)) !== JSON.stringify(mintConfirmStableValue(state.registry))) return { ok: false };
  for (const path of new Set(state.taskIdPreparations.map((entry) => normalizeVaultRelativePath(entry.path || "")))) {
    if (!path || !freshFiles.has(path)) continue;
    const prepared = applyTiePromptPreparations(freshFiles.get(path), path, state.taskIdPreparations);
    if (prepared === null) return { ok: false };
    freshFiles.set(path, prepared);
  }
  const locateFresh = (refs) => {
    const located = [];
    for (const ref of refs) {
      const row = relocateBlocksEditRef(ref, freshFiles.get(normalizeVaultRelativePath(ref && ref.path)));
      if (!row) return null;
      located.push(row);
    }
    return located;
  };
  const freshSources = locateFresh(state.sources);
  const freshAdd = locateFresh(state.add);
  const freshRemove = locateFresh(state.remove);
  if (!freshSources || !freshAdd || !freshRemove) return { ok: false };
  const freshResolveLinkpath = plugin.dependencyLinkpathResolver();
  if (freshAdd.length > 0) {
    const freshGuardFiles = await plugin.readBlocksEditGuardNotes(freshFiles, freshSources, freshVaultFiles, freshResolveLinkpath);
    const freshGuard = checkBlocksEditGuards({ sources: freshSources, add: freshAdd, remove: freshRemove, files: freshGuardFiles });
    if (!freshGuard.ok || JSON.stringify(mintConfirmStableValue(freshGuardFiles)) !== JSON.stringify(mintConfirmStableValue(state.guardFiles))) return { ok: false };
  }
  const freshLanesByPath = new Map();
  for (const ref of freshAdd) {
    const path = normalizeVaultRelativePath(ref && ref.path);
    if (!path || freshLanesByPath.has(path) || !freshFiles.has(path)) continue;
    const prep = await plugin.prepareSubtreeForDependencyPlan(path, freshFiles.get(path), { files: freshFiles, add: freshSources, remove: [], today: state.today });
    if (prep && Array.isArray(prep.lanes) && prep.lanes.length > 0) freshLanesByPath.set(path, prep.lanes);
  }
  if (JSON.stringify(mintConfirmStableValue(freshLanesByPath)) !== JSON.stringify(mintConfirmStableValue(state.lanesByPath))) return { ok: false };
  const freshVaultContents = freshRemove.length > 0
    ? await plugin.readDependencyRecoveryVaultContents(freshSources[0] && freshSources[0].path, freshFiles.get(normalizeVaultRelativePath((freshSources[0] && freshSources[0].path) || "")) || "")
    : null;
  if (JSON.stringify(mintConfirmStableValue(freshVaultContents)) !== JSON.stringify(mintConfirmStableValue(state.vaultContents))) return { ok: false };
  return {
    ok: true,
    ctx: {
      ...state.mcCtx,
      sources: freshSources, add: freshAdd, remove: freshRemove,
      files: freshFiles, vaultFiles: freshVaultFiles,
      resolveLinkpath: freshResolveLinkpath,
      blocksLinesEnabled: freshBlocksLinesEnabled,
      lanesByPath: freshLanesByPath,
      recovery: { ...state.mcCtx.recovery, registry: freshRegistry, vaultContents: freshVaultContents },
    },
  };
}

async function revalidateRelationMintSnapshot(plugin, state) {
  const freshFiles = await readMintConfirmFreshFiles(plugin, state.preimages, null, "");
  if (!mintConfirmSnapshotMatches(state.preimages, freshFiles)) return null;
  const freshVaultFiles = plugin.readDependencyVaultFileList() || [...freshFiles.keys()];
  if (JSON.stringify(mintConfirmStableValue(freshVaultFiles)) !== JSON.stringify(mintConfirmStableValue(state.vaultFiles))) return null;
  const freshLines = state.args.linkedFromLinesEnabled !== undefined ? state.args.linkedFromLinesEnabled === true : loadRelationsLinkedFromLinesEnabled();
  const freshMentions = state.args.linkedFromMentionsEnabled !== undefined ? state.args.linkedFromMentionsEnabled === true : loadRelationsLinkedFromMentionsEnabled();
  if (freshLines !== state.linkedFromLinesEnabled || freshMentions !== state.linkedFromMentionsEnabled) return null;
  if (!state.hasInjectedClosePolicy && JSON.stringify(mintConfirmStableValue(loadRelationsCloseLabels())) !== JSON.stringify(mintConfirmStableValue(state.closeLabels))) return null;
  const resolveLinkpath = plugin.dependencyLinkpathResolver();
  return { files: freshFiles, vaultFiles: freshVaultFiles, resolveLinkpath };
}

async function revalidateLocalDependencyMintSnapshot(plugin, state) {
  const freshContent = String(state.editor && state.editor.getValue ? state.editor.getValue() || "" : "");
  if (freshContent !== state.originalContent) return { ok: false };
  const freshVaultFiles = plugin.readDependencyVaultFileList();
  if (JSON.stringify(mintConfirmStableValue(freshVaultFiles)) !== JSON.stringify(mintConfirmStableValue(state.vaultFiles))) return { ok: false };
  const freshBlocksLinesEnabled = loadBlocksLinesEnabled();
  if (freshBlocksLinesEnabled !== state.blocksLinesEnabled) return { ok: false };
  return {
    ok: true,
    ctx: {
      content: state.content,
      parentPath: state.parentPath,
      parentLine: state.parentLine,
      add: state.add,
      remove: [],
      files: new Map([[state.parentPath, state.content]]),
      vaultFiles: freshVaultFiles,
      resolveLinkpath: plugin.dependencyLinkpathResolver(),
      blocksLinesEnabled: freshBlocksLinesEnabled,
    },
  };
}

async function revalidateCountedLocalMintSnapshot(plugin, state) {
  const freshContent = String(state.editor && state.editor.getValue ? state.editor.getValue() || "" : "");
  if (freshContent !== state.originalContent || loadBlocksLinesEnabled() !== state.blocksLinesEnabled) return { ok: false };
  const freshVaultFiles = plugin.readDependencyVaultFileList();
  if (JSON.stringify(mintConfirmStableValue(freshVaultFiles)) !== JSON.stringify(mintConfirmStableValue(state.vaultFiles))) return { ok: false };
  const freshRegistry = await readTasksStatusRegistry(plugin.app);
  if (JSON.stringify(mintConfirmStableValue(freshRegistry)) !== JSON.stringify(mintConfirmStableValue(state.registry))) return { ok: false };
  const freshVaultContents = state.operation === "remove" && state.hasQuestionSource
    ? await plugin.readDependencyRecoveryVaultContents(state.parentPath, freshContent)
    : null;
  if (JSON.stringify(mintConfirmStableValue(freshVaultContents)) !== JSON.stringify(mintConfirmStableValue(state.vaultContents))) return { ok: false };
  const freshSubtree = await plugin.prepareSubtreeForDependencyPlan(
    state.parentPath,
    freshContent,
    {
      files: new Map([[state.parentPath, freshContent]]),
      add: state.operation === "add" ? [true] : [],
      remove: state.operation === "remove" ? [true] : [],
      today: state.today,
    },
  );
  if (JSON.stringify(mintConfirmStableValue(freshSubtree && freshSubtree.lanes || [])) !== JSON.stringify(mintConfirmStableValue(state.subtreePrep && state.subtreePrep.lanes || []))) return { ok: false };
  return { ok: true, files: new Map([[state.parentPath, freshContent]]) };
}

async function revalidateCountedVaultMintSnapshot(plugin, state) {
  const freshFiles = await readMintConfirmFreshFiles(plugin, state.preimages, state.editor, state.parentPath);
  if (!mintConfirmSnapshotMatches(state.preimages, freshFiles)) return null;
  const freshVaultFiles = plugin.readDependencyVaultFileList();
  if (JSON.stringify(mintConfirmStableValue(freshVaultFiles)) !== JSON.stringify(mintConfirmStableValue(state.vaultFiles))) return null;
  if (loadBlocksLinesEnabled() !== state.blocksLinesEnabled) return null;
  const freshRegistry = await readTasksStatusRegistry(plugin.app);
  if (JSON.stringify(mintConfirmStableValue(freshRegistry)) !== JSON.stringify(mintConfirmStableValue(state.registry))) return null;
  const freshContent = String(freshFiles.get(state.parentPath) || "");
  const freshVaultContents = state.needsRecovery
    ? await plugin.readDependencyRecoveryVaultContents(state.parentPath, freshContent)
    : null;
  if (JSON.stringify(mintConfirmStableValue(freshVaultContents)) !== JSON.stringify(mintConfirmStableValue(state.vaultContents))) return null;
  const freshSubtree = typeof plugin.prepareSubtreeForDependencyPlan === "function"
    ? await plugin.prepareSubtreeForDependencyPlan(
        state.parentPath,
        freshContent,
        { files: new Map([[state.parentPath, freshContent]]), add: state.remove ? [] : [true], remove: state.remove ? [true] : [], today: state.today },
      )
    : null;
  if (JSON.stringify(mintConfirmStableValue(freshSubtree && freshSubtree.lanes || [])) !== JSON.stringify(mintConfirmStableValue(state.subtreeLanes || []))) return null;
  return freshFiles;
}

function withMintConfirmRequestIdentity(request, path, line, rawLine, note) {
  return Object.freeze({
    ...request,
    key: mintConfirmKey(path, line),
    path: normalizeVaultRelativePath(path),
    line,
    rawLine: String(rawLine || ""),
    note: String(note || path || ""),
  });
}

function trackCountedMintSources(targets) {
  return (Array.isArray(targets) ? targets : []).map((snapshot) => ({ snapshot, line: snapshot.line }));
}

function countedVaultMintNeedsRecovery(remove, content, sources) {
  return Boolean(remove) && String(content || "").split(/\r?\n/).some((line, index) =>
    (sources || []).some((source) => source.line === index) && getObsidianTaskCheckboxStatus(String(line || "")) === "?",
  );
}

function consumeMintConfirmOverride(overrides, consumed, path, line) {
  const key = mintConfirmKey(path, line);
  const id = overrides.get(key);
  if (id) consumed.add(key);
  return id;
}

async function confirmCountedVaultMintBatch(plugin, requests, confirmFn, state) {
  const decided = await runMintConfirmCallback(requests, confirmFn);
  if (decided.status === "cancelled") return { cancelled: true };
  if (decided.status !== "confirmed") return { ok: false };
  const files = await revalidateCountedVaultMintSnapshot(plugin, state);
  if (!files || !validateMintConfirmOverridesAgainstFiles(requests, decided.overrides, files)) return { ok: false };
  return { ok: true, overrides: decided.overrides };
}
