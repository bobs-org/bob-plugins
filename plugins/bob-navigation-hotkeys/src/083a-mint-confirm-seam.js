// Mint-confirm seam shared helpers (phase bob-cli-vu.1).
// Pure planner overrides + confirmMintedIds callback plumbing sit here so
// near-limit fragments (080, 580, 420, ...) stay under 1000 lines.
function mintConfirmKey(path, line) {
  return `${normalizeVaultRelativePath(path || "")}\x00${Math.floor(Number(line))}`;
}

function normalizeMintConfirmOverrideId(id) {
  return normalizeBulletPropertyValue(id || "");
}

function buildMintConfirmRequest(entry = {}) {
  const path = normalizeVaultRelativePath(entry.path || "");
  const line = Math.floor(Number(entry.line));
  const suggestedId = normalizeBulletPropertyValue(entry.suggestedId || "");
  const reason = String(entry.reason || "blocks");
  const rawLine = String(entry.rawLine || "");
  const key = mintConfirmKey(path, line);
  const note = String(entry.note || path);
  return Object.freeze({ key, path, line, rawLine, suggestedId, reason, note });
}

function mintConfirmOverridesFrom(input) {
  const out = new Map();
  if (input instanceof Map) {
    for (const [key, value] of input) {
      const id = normalizeMintConfirmOverrideId(value);
      if (key && id) out.set(String(key), id);
    }
    return out;
  }
  if (input && typeof input === "object") {
    for (const key of Object.keys(input)) {
      const id = normalizeMintConfirmOverrideId(input[key]);
      if (key && id) out.set(String(key), id);
    }
  }
  return out;
}

function mintConfirmRequestsKeySet(requests) {
  return new Set((Array.isArray(requests) ? requests : []).map((entry) => String(entry && entry.key || "")));
}

// Validate override ids: non-empty, block-id grammar, distinct.
function validateMintConfirmOverrides(requests, overrides) {
  const keys = mintConfirmRequestsKeySet(requests);
  if (overrides.size !== keys.size) return false;
  for (const key of keys) {
    if (!overrides.has(key)) return false;
  }
  const seen = new Set();
  const re = typeof BULLET_PROPERTY_BLOCK_ID_RE !== "undefined" ? BULLET_PROPERTY_BLOCK_ID_RE : /^[A-Za-z0-9-]+$/;
  for (const id of overrides.values()) {
    if (!id || !re.test(id)) return false;
    if (seen.has(id)) return false;
    seen.add(id);
  }
  return true;
}

async function runMintConfirmCallback(requests, confirmMintedIds) {
  if (typeof confirmMintedIds !== "function") return { status: "no-callback" };
  if (!Array.isArray(requests) || requests.length === 0) return { status: "no-mints" };
  let result = null;
  try {
    result = await confirmMintedIds(requests.map((entry) => Object.freeze({ ...entry })));
  } catch (_error) {
    return { status: "error", reason: "confirm-threw" };
  }
  if (result === null || result === undefined) return { status: "cancelled" };
  const overrides = mintConfirmOverridesFrom(result);
  // A callback returning an empty map for non-empty requests drops every
  // confirmed id: refuse rather than writing.
  if (overrides.size === 0) return { status: "cancelled" };
  if (!validateMintConfirmOverrides(requests, overrides)) return { status: "mismatch" };
  return { status: "confirmed", overrides };
}

function mintConfirmCancelledResult() {
  return Object.freeze({ ok: false, reason: "block-id-cancelled" });
}

function mintConfirmStaleResult() {
  return Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true });
}

// Pure relation "would mint" pre-pass. Lists the sources that would gain a
// `^id` for a LINKED FROM mirror. No writes. `args.files` is a Map of
// path -> content; `args.sources` are `{path,line?,blockId?}`; add/remove/
// relabel are target refs `{path,blockId}`. `sourceBlockIds` overrides, when
// given, satisfy a would-be mint so it is not reported.
function planRelationSourceMints(args = {}) {
  const files = args.files instanceof Map ? args.files : new Map(Object.entries(args.files || {}));
  const vaultFiles = Array.isArray(args.vaultFiles) ? args.vaultFiles : [...files.keys()];
  const resolveLinkpath = typeof args.resolveLinkpath === "function" ? args.resolveLinkpath : null;
  const linkedFromLinesEnabled = args.linkedFromLinesEnabled === true;
  const previousDailyPath = args.previousDailyPath || "";
  const overrides = mintConfirmOverridesFrom(args.sourceBlockIds);
  if (!linkedFromLinesEnabled) return Object.freeze([]);
  const targets = [...(args.add || []), ...(args.remove || []), ...(args.relabel || [])];
  const uniqueTargets = [];
  const seenTargets = new Set();
  for (const target of targets) {
    const path = normalizeVaultRelativePath(target && target.path);
    const blockId = normalizeBulletPropertyValue(target && target.blockId);
    if (!path || !blockId) continue;
    const key = `${path}\x00${blockId}`;
    if (seenTargets.has(key)) continue;
    seenTargets.add(key);
    uniqueTargets.push({ path, blockId });
  }
  const writableMirrors = uniqueTargets.filter((target) => {
    try {
      return relationPathIsWritable(target.path, previousDailyPath) === true;
    } catch (_error) {
      return false;
    }
  });
  if (writableMirrors.length === 0) return Object.freeze([]);
  const out = [];
  for (const source of Array.isArray(args.sources) ? args.sources : []) {
    const path = normalizeVaultRelativePath(source && source.path);
    if (!path || !files.has(path)) continue;
    const content = String(files.get(path) || "");
    const lines = content.split(/\r?\n/);
    let sourceLine = Math.floor(Number(source && source.line));
    const sourceBlockIdHint = normalizeBulletPropertyValue(source && source.blockId);
    if (sourceBlockIdHint) {
      const found = findTaskLineByTrailingBlockId(lines, sourceBlockIdHint);
      if (found !== null) sourceLine = found;
    }
    if (!Number.isInteger(sourceLine) || sourceLine < 0 || sourceLine >= lines.length) continue;
    const liveBlockId = getTrailingBlockId(lines[sourceLine] || "");
    if (liveBlockId) continue;
    const key = mintConfirmKey(path, sourceLine);
    if (overrides.has(key)) continue;
    // Mirror need comes from the LINKS plan report: any add/relabel/remove
    // that changes the line requires the source identity.
    let report = null;
    try {
      const children = findLinksChildren(lines, sourceLine);
      const existingRows = children.flatMap((index) =>
        relationLinksRows(path, lines[index], resolveLinkpath, vaultFiles),
      );
      const linkFor = (target) => storedRelationLinkForTarget(existingRows, target, path, vaultFiles);
      const planned = planLinksEdit(content, sourceLine, {
        add: (args.add || []).map((target) => ({ link: linkFor(target), label: target.label })),
        remove: (args.remove || []).map((target) => linkFor(target)),
        relabel: (args.relabel || []).map((target) => ({ link: linkFor(target), label: target.label })),
      });
      if (!planned.ok) continue;
      report = planned.report;
    } catch (_error) {
      continue;
    }
    const changed = report && ((report.added || []).length + (report.relabeled || []).length + (report.removed || []).length) > 0;
    if (!changed) continue;
    const used = new Set();
    for (const match of String(content).matchAll(/\^([A-Za-z0-9-]+)(?=\s|$)/g)) used.add(match[1]);
    const suggestedId = mintDependentBlockId(lines[sourceLine], used);
    out.push(buildMintConfirmRequest({
      path,
      line: sourceLine,
      rawLine: lines[sourceLine],
      suggestedId,
      reason: "relation",
      note: path,
    }));
  }
  return Object.freeze(out);
}

function collectDependencyMintRequests(plan, secondPlan) {
  if (plan && Array.isArray(plan.mintedDependents) && plan.mintedDependents.length > 0) return plan.mintedDependents;
  const out = [];
  if (plan && plan.mintedDependent) out.push(plan.mintedDependent);
  if (secondPlan && secondPlan.mintedDependent) {
    if (!out.some((entry) => entry.key === secondPlan.mintedDependent.key)) out.push(secondPlan.mintedDependent);
  }
  return Object.freeze(out);
}

async function mintConfirmDependencyPlans({ plan, secondPlan, secondDependent, confirmMintedIds, ctx }) {
  const requests = collectDependencyMintRequests(plan, secondPlan);
  if (!requests || requests.length === 0) return { ok: true, plan, secondPlan };
  if (typeof confirmMintedIds !== "function") return { ok: true, plan, secondPlan };
  const decided = await runMintConfirmCallback(requests, confirmMintedIds);
  if (decided.status === "cancelled") return { ok: false, result: mintConfirmCancelledResult() };
  if (decided.status === "mismatch" || decided.status === "error") return { ok: false, result: Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true }) };
  if (decided.status !== "confirmed") return { ok: true, plan, secondPlan };
  const overrides = decided.overrides;
  const firstKey = requests.length > 0 ? requests[0].key : null;
  const secondKey = requests.length > 1 ? requests[1].key : (secondPlan && secondPlan.mintedDependent ? secondPlan.mintedDependent.key : null);
  const firstOverride = firstKey ? overrides.get(firstKey) : null;
  const secondOverride = secondKey ? overrides.get(secondKey) : null;
  const baseRecovery = { registry: ctx.registry, today: ctx.today, vaultContents: ctx.vaultContents, markUnblockedLine: ctx.markUnblockedLine, ...(ctx.scopeFlags || {}) };
  let first;
  try {
    first = planDependencyEdit({ content: ctx.content, parentLine: ctx.parentLine, parentPath: ctx.parentPath, add: ctx.add, remove: ctx.remove, files: ctx.files, vaultFiles: ctx.vaultFiles, resolveLinkpath: ctx.resolveLinkpath, blocksLinesEnabled: ctx.blocksLinesEnabled, ...(ctx.blocksExisting ? { blocksExisting: ctx.blocksExisting } : {}), mirrorTouch: ctx.mirrorTouch, ...(ctx.lanes ? { projectLaneStatuses: ctx.lanes } : {}), recovery: baseRecovery, ...(firstOverride ? { dependentBlockId: firstOverride } : {}) });
  } catch (_error) {
    return { ok: false, result: Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true }) };
  }
  if (!first.ok) return { ok: false, result: Object.freeze({ ok: false, reason: first.reason || "changed — reopen" }) };
  if (first.mintedDependent) return { ok: false, result: Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true }) };
  let second = secondPlan;
  if (ctx.secondDependent && (Array.isArray(ctx.secondDependent.add) || Array.isArray(ctx.secondDependent.remove))) {
    const secondAdd = Array.isArray(ctx.secondDependent.add) ? ctx.secondDependent.add : [];
    const secondRemove = Array.isArray(ctx.secondDependent.remove) ? ctx.secondDependent.remove : [];
    if (secondAdd.length > 0 || secondRemove.length > 0) {
      const mapped = mapLineThroughLineEdits(ctx.secondDependent.parentLine, first.lineEdits);
      if (mapped === null) return { ok: false, result: Object.freeze({ ok: false, reason: "changed — reopen" }) };
      const secondFiles = new Map(ctx.files);
      secondFiles.set(ctx.parentPath, first.nextContent);
      try {
        second = planDependencyEdit({ content: first.nextContent, parentLine: mapped, parentPath: ctx.parentPath, add: secondAdd, remove: secondRemove, files: secondFiles, vaultFiles: ctx.vaultFiles, resolveLinkpath: ctx.resolveLinkpath, blocksLinesEnabled: ctx.blocksLinesEnabled, mirrorTouch: ctx.mirrorTouch, ...(ctx.lanes ? { projectLaneStatuses: ctx.lanes } : {}), recovery: baseRecovery, ...(secondOverride ? { dependentBlockId: secondOverride } : {}) });
      } catch (_error) {
        return { ok: false, result: Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true }) };
      }
      if (!second.ok) return { ok: false, result: Object.freeze({ ok: false, reason: second.reason || "changed — reopen" }) };
      if (second.mintedDependent) return { ok: false, result: Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true }) };
      const composed = composeTieDependencyPlans(first, second);
      return { ok: true, plan: composed, secondPlan: second };
    }
  }
  return { ok: true, plan: first, secondPlan: second };
}

async function mintConfirmBlocksPlans({ plan, confirmMintedIds, ctx }) {
  const requests = Array.isArray(plan.mintedDependents) ? plan.mintedDependents : [];
  if (!requests || requests.length === 0) return { ok: true, plan };
  if (typeof confirmMintedIds !== "function") return { ok: true, plan };
  const decided = await runMintConfirmCallback(requests, confirmMintedIds);
  if (decided.status === "cancelled") return { ok: false, result: mintConfirmCancelledResult() };
  if (decided.status === "mismatch" || decided.status === "error") return { ok: false, result: Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true }) };
  if (decided.status !== "confirmed") return { ok: true, plan };
  let replanned;
  try {
    replanned = planBlocksEdit({ sources: ctx.sources, add: ctx.add, remove: ctx.remove, files: ctx.files, vaultFiles: ctx.vaultFiles, resolveLinkpath: ctx.resolveLinkpath, blocksLinesEnabled: ctx.blocksLinesEnabled, stamper: ctx.stamper, dateText: ctx.dateText, projectLaneStatusesByPath: ctx.lanesByPath, recovery: ctx.recovery, dependentBlockIds: decided.overrides });
  } catch (_error) {
    return { ok: false, result: Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true }) };
  }
  if (!replanned.ok) return { ok: false, result: Object.freeze({ ok: false, reason: replanned.reason || "changed — reopen" }) };
  if (Array.isArray(replanned.mintedDependents) && replanned.mintedDependents.length > 0) return { ok: false, result: Object.freeze({ ok: false, reason: "changed — reopen", notice: "changed — reopen", stale: true }) };
  return { ok: true, plan: replanned };
}
