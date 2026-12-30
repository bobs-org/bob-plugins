// Moving-close presentation and state for the Links relation label stage.
// The reverse-index estimate is local and synchronous; the report summary
// preserves bob's named outcomes for the later delegated confirmation flow.
const RELATION_MOVE_MULTI_TARGET_MESSAGE =
  "⛓ moving dependents needs one target · relate them one at a time";
const RELATION_MOVE_MOBILE_MESSAGE = "⛓ moving dependents needs the desktop app";
const RELATION_MOVE_UPDATE_LEDGER_MESSAGE = "Update Bob Ledger Tools to move dependents";
const RELATION_MOVE_UPDATE_BOB_MESSAGE = "Update bob to move dependents";
const RELATION_MOVE_CAPABILITY_PENDING_MESSAGE = "Checking bob task relate support…";

function relationMoveIdentity(ref) {
  const value = ref && typeof ref === "object" ? ref : {};
  const path = normalizeVaultRelativePath(value.path || value.note_path || "");
  const blockId = normalizeBulletPropertyValue(
    value.blockId || value.block_id || value.existingBlockId || "",
  );
  if (path && blockId) return `${path}\x00${blockId}`;
  const id = normalizeBulletPropertyValue(value.idField || value.id || "");
  if (id) return `id:${id}`;
  const line = Number(value.line);
  if (path && Number.isInteger(line) && line >= 0) return `${path}\x00line:${line}`;
  return path ? `${path}\x00?` : "";
}

function relationMoveResolveGesture(args = {}) {
  const linkedFrom = args.linkedFrom === true;
  const stageSources = Array.isArray(args.sources) ? args.sources : [];
  const selected = Array.isArray(args.targets) ? args.targets : [];
  if (!linkedFrom && selected.length > 1) {
    return { ok: false, error: RELATION_MOVE_MULTI_TARGET_MESSAGE };
  }
  const sources = linkedFrom ? selected : stageSources;
  const target = linkedFrom ? stageSources[0] : selected[0];
  // A relation can still be added when its close preview contains no live
  // source effects. Keep that as a verified zero estimate instead of
  // turning an already-closed/no-op source into a moving-close refusal.
  if (!target || !target.path) {
    return { ok: false, error: "Moving dependents needs source tasks and one target task." };
  }
  return { ok: true, sources, target, linkedFrom };
}

function relationMoveSourceQuery(source) {
  const path = normalizeVaultRelativePath((source && source.path) || "");
  const blockId = normalizeBulletPropertyValue(
    source && (source.blockId || source.block_id || source.existingBlockId),
  );
  const idField = normalizeBulletPropertyValue(
    source && (source.idField || source.id || source.existingIdField),
  );
  const aliases = [];
  if (idField) aliases.push(idField);
  if (blockId) {
    aliases.push(blockId);
    try {
      const encoded = tryDependencyId(path, blockId);
      if (encoded) aliases.push(normalizeBulletPropertyValue(encoded));
    } catch (_error) {
      // The canonical path/block key below still covers the parsed edges.
    }
  }
  return {
    key: path && blockId ? dependencyStageRowKey(path, blockId) : null,
    aliases: [...new Set(aliases.filter(Boolean))],
  };
}

function relationMoveEstimateRevision(sources, target, rows) {
  return JSON.stringify({
    sources: (Array.isArray(sources) ? sources : []).map((source) => ({
      identity: relationMoveIdentity(source),
      text: String((source && (source.text || source.displayText)) || ""),
      status: String((source && source.status) || ""),
      outcome: String((source && source.outcome) || ""),
      rawLine: String((source && source.rawLine) || ""),
    })),
    target: {
      identity: relationMoveIdentity(target),
      text: String((target && (target.text || target.displayText)) || ""),
      status: String((target && target.status) || ""),
      kind: String((target && (target.kind || target.taskKind)) || ""),
      rawLine: String((target && target.rawLine) || ""),
    },
    dependents: (Array.isArray(rows) ? rows : []).map((row) => ({
      identity: relationMoveIdentity(row) || String(row && row.key || ""),
      text: String((row && (row.displayText || row.text)) || ""),
      status: String((row && row.status) || ""),
      open: row && row.open !== false,
      rawLine: String((row && row.rawLine) || ""),
      dependsOn: (Array.isArray(row && row.dependsOn) ? row.dependsOn : []).map(String),
    })),
  });
}

function relationMoveEstimateFromStage(stage, sources, target) {
  const sourceList = Array.isArray(sources) ? sources : [];
  if (
    !stage || stage.cacheReady !== true || !(stage.edges instanceof Map) ||
    !stage.index || typeof collectBlocksStageCurrent !== "function"
  ) {
    return Object.freeze({
      available: false,
      count: null,
      dependents: Object.freeze([]),
      revision: "unavailable",
      reason: "dependency-index-unavailable",
    });
  }
  const sourceQueries = sourceList.map(relationMoveSourceQuery).filter(
    (source) => source.key || source.aliases.length > 0,
  );
  const targetIdentity = relationMoveIdentity(target);
  const byIdentity = new Map();
  for (const source of sourceQueries) {
    for (const row of collectBlocksStageCurrent(stage, [source])) {
      if (!row || row.open === false) continue;
      const identity = relationMoveIdentity(row) || String(row.key || "");
      if (!identity || identity === targetIdentity || byIdentity.has(identity)) continue;
      byIdentity.set(identity, Object.freeze({
        path: normalizeVaultRelativePath(row.path || ""),
        line: Number.isInteger(row.line) ? row.line : null,
        blockId: normalizeBulletPropertyValue(row.blockId || "") || null,
        text: String(row.displayText || row.text || "that dependent"),
        status: String(row.status || ""),
        rawLine: String(row.rawLine || ""),
        dependsOn: Object.freeze((Array.isArray(row.dependsOn) ? row.dependsOn : []).map(String)),
        identity,
        key: String(row.key || identity),
      }));
    }
  }
  const dependents = [...byIdentity.values()];
  return Object.freeze({
    available: true,
    count: dependents.length,
    dependents: Object.freeze(dependents),
    revision: relationMoveEstimateRevision(sourceList, target, dependents),
    reason: "",
  });
}

function relationMoveCountNoun(count) {
  return `${count} ${count === 1 ? "dependent" : "dependents"}`;
}

function relationMoveLabelRowMeta(effect) {
  return `${effect === "cancel" ? "⊘ cancels" : "✓ completes"} · ⛓ moves dependents`;
}

function relationMoveSummaryClause(count, target, dryRun = false) {
  const amount = Math.max(0, Math.floor(numericOrDefault(count, 0)));
  const title = String(target || "that task").trim() || "that task";
  return `· ${dryRun ? "would move" : "moved"} ${relationMoveCountNoun(amount)} to “${title}”`;
}

function relationMoveEstimateClause(estimate, target) {
  if (!estimate || estimate.available !== true) {
    return "⛓ dependent count unavailable · bob will check the move";
  }
  if (estimate.count === 0) return "⛓ no other open dependents";
  const count = estimate.count;
  return `⛓ may move ${relationMoveCountNoun(count)} to “${String(target || "that task")}"`;
}

function relationMoveTargetCaveatForState(state) {
  if (!state || !state.configured) return "";
  if (state.authoritative) {
    const verdict = (state.authoritative.targetVerdicts || [])[0];
    return verdict
      ? relationMoveTargetUnavailableCaveat(
          state.authoritative.target,
          verdict.verdict,
          state.authoritative.stayed.length,
          true,
        )
      : "";
  }
  const target = state.target || {};
  const path = normalizeVaultRelativePath(target.path || "");
  const rawLine = String(target.rawLine || "");
  const status = String(target.status || (rawLine ? getObsidianTaskCheckboxStatus(rawLine) : ""));
  const kind = String(target.kind || target.taskKind || "").toLowerCase();
  let verdict = "";
  if (kind === "event" || kind === "event_task" || target.isEventTask === true) verdict = "event_task";
  else if (path.startsWith("done/")) verdict = "archived";
  else if (
    path && path === normalizeVaultRelativePath(state.previousDailyPath || "")
  ) verdict = "read_only";
  else if (["x", "X", "-"].includes(status)) verdict = "closed";
  const count = state.estimate && state.estimate.available ? state.estimate.count : 0;
  if (!verdict || count <= 0) return "";
  return relationMoveTargetUnavailableCaveat(target, verdict, count, false);
}

function relationMoveCloseConsequenceText(preview, state, effect) {
  if (!state || !state.configured || !preview) return "";
  if (state.inFlight === "preview") return "⛓ checking with bob…";
  if (state.inFlight === "apply") return "⛓ moving dependents…";
  const complete = effect === "complete";
  const closed = complete
    ? (Array.isArray(preview.completes) ? preview.completes : [])
    : (Array.isArray(preview.cancels) ? preview.cancels : []);
  if (closed.length === 0) return "";
  const title = (row) => String((row && row.text) || "task");
  const first = closed[0];
  const sourceText = closed.length === 1
    ? `${complete ? "✓ Completes" : "⊘ Cancels"} “${title(first)}”`
    : `${complete ? "✓ Completes" : "⊘ Cancels"} ${closed.length} tasks`;
  let dependentDetail = "";
  if (state.authoritative) {
    dependentDetail = relationMoveAuthoritativeText(state.authoritative);
  } else {
    const targetTitle = (state.target &&
      (state.target.displayText || state.target.text || state.target.blockId)) || "that task";
    dependentDetail = relationMoveEstimateClause(state.estimate, targetTitle);
  }
  const parts = [];
  if (!complete && first && first.blockId) parts.push("removes its links from today's open Pomodoros");
  if (complete) parts.push("offers successors");
  if (closed.length === 1 && first && first.projectOpenTasks !== null && first.projectOpenTasks !== undefined) {
    const count = first.projectOpenTasks;
    if (complete) {
      parts.push(count === 1 ? "its 1 open task stays open" : `its ${count} open tasks stay open`);
    } else {
      parts.push(projectCancelScopePhrase(count, first.projectOpenSubprojects));
    }
  }
  const detail = dependentDetail
    ? dependentDetail.startsWith("·") ? ` ${dependentDetail}` : ` · ${dependentDetail}`
    : "";
  return `${sourceText}${detail}${parts.length > 0 ? ` · ${parts.join(" · ")}` : ""}`;
}

function relationMoveTaskCompleteBuckets(taskComplete) {
  const summary = taskComplete && typeof taskComplete === "object" ? taskComplete : {};
  return [
    ...(Array.isArray(summary.unblocked) ? summary.unblocked : []),
    ...(Array.isArray(summary.relation_successors) ? summary.relation_successors : []),
    ...(Array.isArray(summary.keep_moving) ? summary.keep_moving : []),
    ...(Array.isArray(summary.note_pull) ? summary.note_pull : []),
  ];
}

function relationMoveGroupMetaMap(pullIn) {
  const map = new Map();
  const root = pullIn && typeof pullIn === "object" ? pullIn : {};
  for (const group of (Array.isArray(root.groups) ? root.groups : [])) {
    if (!group || typeof group !== "object") continue;
    const name = String(group.group || "");
    if (!name || map.has(name)) continue;
    const copy = group.copy && typeof group.copy === "object" ? group.copy : {};
    map.set(name, Object.freeze({
      group: name,
      header: String(copy.title || group.header || (name === "hand_off" ? "Hand off" : name.replace(/_/g, " "))),
      caption: String(copy.why || group.caption || ""),
      tag: String(copy.tag || group.tag || ""),
      project: String(group.project || ""),
      note: String(group.note || ""),
      folded: group.folded && typeof group.folded === "object" ? Object.freeze({ ...group.folded }) : Object.freeze({}),
    }));
  }
  return map;
}

function relationMoveOfferFromRow(row, groupMeta) {
  if (!row || typeof row !== "object") return null;
  const offer = row.offer && typeof row.offer === "object" ? row.offer : null;
  if (!offer) return null;
  const key = String(offer.key || "");
  if (!key) return null;
  const groupName = String(offer.group || "");
  const meta = groupName && groupMeta && groupMeta.get(groupName) ? groupMeta.get(groupName) : Object.freeze({});
  const dest = offer.destination && typeof offer.destination === "object" ? offer.destination : {};
  const n = Number.isInteger(offer.n) ? offer.n : null;
  return Object.freeze({
    key,
    n,
    group: groupName,
    groupMeta: meta,
    selected: offer.selected === true,
    block_id_needed: offer.block_id_needed === true,
    destination: Object.freeze({ ...dest }),
    note_path: String(row.note_path || row.path || ""),
    block_id: String(row.block_id || row.blockId || ""),
    line: Number.isInteger(row.line) ? row.line : null,
    text: String(row.text || ""),
    status: String(row.status_symbol || row.status || ""),
    status_name: String(row.status_name || ""),
    entry_name: String(dest.entry_name || ""),
    row: Object.freeze({ ...row }),
    offer: Object.freeze({ ...offer }),
  });
}

function relationMoveCollectOffers(report) {
  const body = report && typeof report === "object" ? report : {};
  const groupMeta = relationMoveGroupMetaMap(body.pull_in);
  const collected = [];
  const seen = new Set();
  const pushRow = (row) => {
    const parsed = relationMoveOfferFromRow(row, groupMeta);
    if (!parsed || seen.has(parsed.key)) return;
    seen.add(parsed.key);
    collected.push(parsed);
  };
  const completes = Array.isArray(body.relation_completes) ? body.relation_completes : [];
  for (const complete of completes) {
    const taskComplete = complete && complete.task_complete && typeof complete.task_complete === "object"
      ? complete.task_complete
      : {};
    for (const row of relationMoveTaskCompleteBuckets(taskComplete)) pushRow(row);
  }
  const notePull = body.note_pull && typeof body.note_pull === "object" ? body.note_pull : {};
  for (const row of (Array.isArray(notePull.successors) ? notePull.successors : [])) pushRow(row);
  collected.sort((left, right) => {
    if (left.n != null && right.n != null && left.n !== right.n) return left.n - right.n;
    if (left.n != null && right.n == null) return -1;
    if (left.n == null && right.n != null) return 1;
    return String(left.key).localeCompare(String(right.key));
  });
  return Object.freeze(collected);
}

function relationMovePicksMatchOffers(picks, offers) {
  if (picks == null || picks === "none") return true;
  const keys = new Set((Array.isArray(offers) ? offers : []).map((offer) => String((offer && offer.key) || "")));
  keys.delete("");
  const list = Array.isArray(picks) ? picks : [picks];
  for (const pick of list) {
    if (pick === "none") continue;
    const key = String((pick && pick.key) || pick || "").trim();
    if (!key || !keys.has(key)) return false;
  }
  return true;
}

function relationMoveHasAppliedClose(report) {
  const body = report && typeof report === "object" ? report : {};
  const cancels = Array.isArray(body.relation_cancels) ? body.relation_cancels : [];
  const completes = Array.isArray(body.relation_completes) ? body.relation_completes : [];
  return cancels.length > 0 || completes.length > 0;
}

function relationMoveOutcomeIdentity(row) {
  return relationMoveIdentity(row) || JSON.stringify({
    text: String((row && row.text) || ""),
    reason: String((row && row.reason) || ""),
  });
}

function relationMoveAgentStartCount(report) {
  const list = report && typeof report === "object" && Array.isArray(report.agent_starts)
    ? report.agent_starts
    : [];
  let count = 0;
  for (const entry of list) {
    if (entry && typeof entry === "object" && !Array.isArray(entry)) count += 1;
  }
  return count;
}

function relationMoveConfirmationNonce(summary, context = {}) {
  const value = summary && typeof summary === "object" ? summary : {};
  const rows = Array.isArray(value.sourceReports) ? value.sourceReports : [];
  const offerRows = Array.isArray(value.offers) ? value.offers : [];
  return JSON.stringify({
    key: value.key || "",
    label: value.label || "",
    effect: value.effect || "",
    direction: context.direction || value.direction || "",
    input: context.inputKey || value.inputKey || "",
    capability: context.capabilityKey || value.capabilityKey || "",
    sourceReports: rows.map((entry) => ({
      source: entry.sourceKey,
      target: entry.targetKey,
      targetVerdict: entry.targetVerdict,
      moved: entry.moved.map((row) => [
        relationMoveOutcomeIdentity(row), String(row.text || ""), String(row.message || ""),
      ]),
      stayed: entry.stayed.map((row) => [
        relationMoveOutcomeIdentity(row), String(row.reason || ""), String(row.message || ""),
      ]),
      message: entry.message,
    })),
    warnings: (Array.isArray(value.warnings) ? value.warnings : []).map((warning) => [
      String((warning && warning.code) || ""), String((warning && warning.message) || warning || ""),
    ]),
    offers: offerRows.map((offer) => String(offer.key || offer.n || JSON.stringify(offer))),
    plannedPaths: value.plannedPaths || [],
  });
}

function relationMovePreviewSummary(report, context = {}) {
  const body = report && typeof report === "object" ? report : {};
  const normalizedLabel = normalizeRelationLabel(String(context.label || ""));
  const effect = String(context.effect || "");
  const rows = [
    ...(Array.isArray(body.relation_cancels) ? body.relation_cancels.map((row) => ({ ...row, effect: "cancel" })) : []),
    ...(Array.isArray(body.relation_completes) ? body.relation_completes.map((row) => ({ ...row, effect: "complete" })) : []),
  ];
  const sourceReports = rows.flatMap((row) => {
    const dependents = row && row.dependents && typeof row.dependents === "object"
      ? row.dependents
      : null;
    if (!dependents) return [];
    const source = row.source && typeof row.source === "object" ? row.source : {};
    const target = row.target && typeof row.target === "object" ? row.target : {};
    return [Object.freeze({
      source: Object.freeze({ ...source }),
      target: Object.freeze({ ...target }),
      sourceKey: relationMoveIdentity(source),
      targetKey: relationMoveIdentity(target),
      effect: row.effect,
      targetVerdict: String(dependents.target_verdict || "unknown"),
      moved: Object.freeze((Array.isArray(dependents.moved) ? dependents.moved : []).map((entry) => Object.freeze({ ...entry }))),
      stayed: Object.freeze((Array.isArray(dependents.stayed) ? dependents.stayed : []).map((entry) => Object.freeze({ ...entry }))),
      movedLines: Object.freeze(Array.isArray(dependents.moved_lines) ? dependents.moved_lines.map(String) : []),
      message: String(dependents.message || ""),
    })];
  });
  const sourceRefs = Array.isArray(context.sources) ? context.sources : [];
  const target = context.target && typeof context.target === "object" ? context.target : {};
  const warnings = Object.freeze((Array.isArray(body.warnings) ? body.warnings : [])
    .filter((warning) => warning && typeof warning === "object")
    .map((warning) => Object.freeze({ ...warning })));
  const plannedPaths = Object.freeze((Array.isArray(body.planned_paths) ? body.planned_paths : [])
    .filter((path) => typeof path === "string"));
  const summary = {
    key: JSON.stringify({
      sources: sourceRefs.map((source) => relationMoveIdentity(source)),
      target: relationMoveIdentity(target),
      label: relationCancelLabelKey(normalizedLabel),
      effect,
    }),
    label: normalizedLabel,
    effect,
    direction: String(context.direction || ""),
    inputKey: String(context.inputKey || ""),
    capabilityKey: String(context.capabilityKey || ""),
    sources: Object.freeze(sourceRefs.map((source) => Object.freeze({ ...source }))),
    target: Object.freeze({ ...target }),
    sourceReports: Object.freeze(sourceReports),
    targetVerdicts: Object.freeze(sourceReports.map((entry) => Object.freeze({
      sourceKey: entry.sourceKey,
      targetKey: entry.targetKey,
      verdict: entry.targetVerdict,
    }))),
    moved: Object.freeze(sourceReports.flatMap((entry) => entry.moved)),
    stayed: Object.freeze(sourceReports.flatMap((entry) => entry.stayed)),
    warnings,
    offers: relationMoveCollectOffers(body),
    plannedPaths,
    // Intentionally omitted from `nonce`: an agent becoming free between
    // preview and apply must not force a fresh confirmation.
    agentStarts: effect === "cancel" ? 0 : relationMoveAgentStartCount(body),
    authoritative: true,
    report: body,
  };
  summary.nonce = relationMoveConfirmationNonce(summary, context);
  return Object.freeze(summary);
}

function relationMoveTargetUnavailableCaveat(target, verdict, stayedCount, confirmed = false) {
  const title = String((target && (target.text || target.title || target.displayText)) || "that task");
  const count = Math.max(0, Math.floor(numericOrDefault(stayedCount, 0)));
  if (count === 0) return "";
  let status = "";
  let event = false;
  switch (String(verdict || "")) {
    case "closed": status = String((target && target.statusName) || "Done"); break;
    case "archived": status = "Archived"; break;
    case "event_task": event = true; break;
    case "read_only": status = "read-only"; break;
    default: return "";
  }
  if (!confirmed) return event
    ? `“${title}” is a calendar event · dependents may stay on the source`
    : `“${title}” is ${status} · dependents may stay on the source`;
  const tail = `${count} ${count === 1 ? "dependent is" : "dependents are"} freed`;
  return event
    ? `“${title}” is a calendar event · nothing to wait on · ${tail}`
    : `“${title}” is ${status} · nothing to wait on · ${tail}`;
}

function relationMoveAuthoritativeText(summary) {
  if (!summary || summary.authoritative !== true) return "";
  const parts = [];
  for (const report of summary.sourceReports || []) {
    if (report.message) parts.push(report.message);
    for (const row of report.moved || []) if (row.message) parts.push(String(row.message));
    for (const row of report.stayed || []) if (row.message) parts.push(String(row.message));
  }
  for (const warning of summary.warnings || []) {
    if (warning && warning.message) parts.push(String(warning.message));
  }
  return [...new Set(parts.filter(Boolean))].join(" · ");
}

function relationMoveConfirmBanner(cancelCount, completeCount, moveCount = null) {
  const cancels = Math.max(0, Math.floor(numericOrDefault(cancelCount, 0)));
  const completes = Math.max(0, Math.floor(numericOrDefault(completeCount, 0)));
  const closes = cancels + completes;
  if (closes < 2) return "";
  const amount = Number.isInteger(moveCount) && moveCount >= 0
    ? ` · ⛓ moves ${relationMoveCountNoun(moveCount)}`
    : "";
  if (cancels > 0 && completes > 0) {
    return `Closes ${closes} tasks · ✓ ${completes} · ⊘ ${cancels}${amount} — ↵ again to confirm`;
  }
  if (completes > 0) return `✓ Completes ${completes} tasks${amount} — ↵ again to confirm`;
  return `⊘ Cancels ${cancels} tasks${amount} — ↵ again to confirm`;
}

function relationMoveFooterEnterLabel(details = {}) {
  if (details.working) return "working…";
  if (details.disabled) return "unavailable";
  if (details.confirming) return "again to confirm";
  const cancels = Math.max(0, Math.floor(numericOrDefault(details.cancelCount, 0)));
  const completes = Math.max(0, Math.floor(numericOrDefault(details.completeCount, 0)));
  if (details.movesDependents === true) {
    if (cancels > 0 && completes > 0) return "link, move deps & close";
    if (completes > 0) return "link, move deps & complete";
    if (cancels > 0) return "link, move deps & cancel";
  }
  return relationCloseFooterEnterLabel(details);
}

class BulletPropertyPickerRelationMovePreviewMixin {
  resetRelationMovePreviewState() {
    this.relationMoveGeneration = (this.relationMoveGeneration || 0) + 1;
    this.relationMoveEstimateStage = null;
    this.relationMoveCapabilityState = { status: "unknown", code: "" };
    this.relationMoveAuthoritativePreview = null;
    this.relationMoveConfirmNonce = null;
    this.relationMoveArmedInputKey = null;
    this.relationMovePendingPicks = null;
    this.relationMovePendingJump = null;
  }

  beginRelationMoveTransaction() {
    this.relationMoveGeneration = (this.relationMoveGeneration || 0) + 1;
    this.relationMoveTxnId = (this.relationMoveTxnId || 0) + 1;
    this.relationMoveBusy = true;
    return { id: this.relationMoveTxnId, generation: this.relationMoveGeneration };
  }

  relationMoveTxnStillCurrent(txn) {
    return Boolean(txn) &&
      txn.id === this.relationMoveTxnId &&
      txn.generation === this.relationMoveGeneration;
  }

  relationMoveLedgerApi() {
    try {
      const plugins = this.app && this.app.plugins && this.app.plugins.plugins;
      const holder = plugins && plugins["bob-ledger-tools"];
      const api = holder && holder.api && holder.api.taskRelate;
      return api && Number(api.version) >= 1 &&
        typeof api.capability === "function" &&
        typeof api.preview === "function" && typeof api.apply === "function"
        ? api
        : null;
    } catch (_error) {
      return null;
    }
  }

  beginRelationMovePreviewStage() {
    this.resetRelationMovePreviewState();
    const config = typeof this.relationCloseLabelsConfig === "function"
      ? this.relationCloseLabelsConfig()
      : null;
    const moving = [config && config.cancel, config && config.complete]
      .some((policy) => Array.isArray(policy && policy.moving) && policy.moving.length > 0);
    if (!moving) return;
    this.refreshRelationMoveDependencyIndex();
    const api = this.relationMoveLedgerApi();
    if (!api) {
      this.relationMoveCapabilityState = {
        status: "missing_api",
        code: "ledger_missing",
        message: RELATION_MOVE_UPDATE_LEDGER_MESSAGE,
      };
      return;
    }
    const generation = this.relationMoveGeneration;
    this.relationMoveCapabilityState = { status: "pending", code: "pending" };
    Promise.resolve()
      .then(() => api.capability())
      .then((result) => {
        if (generation !== this.relationMoveGeneration || this.stage !== "relation-label") return;
        const value = result && typeof result === "object" ? result : {};
        if (value.ok === true) {
          this.relationMoveCapabilityState = { status: "ready", code: "ok", present: true };
        } else if (value.code === "desktop_only") {
          this.relationMoveCapabilityState = {
            status: "mobile",
            code: "desktop_only",
            message: RELATION_MOVE_MOBILE_MESSAGE,
          };
        } else if (["unsupported", "bad-shape", "bad-version"].includes(String(value.code || ""))) {
          this.relationMoveCapabilityState = {
            status: "unsupported",
            code: String(value.code || "unsupported"),
            message: RELATION_MOVE_UPDATE_BOB_MESSAGE,
          };
        } else {
          this.relationMoveCapabilityState = {
            status: "pending",
            code: String(value.code || "failed"),
            message: RELATION_MOVE_CAPABILITY_PENDING_MESSAGE,
          };
        }
        this.relationMoveAuthoritativePreview = null;
        this.relationMoveConfirmNonce = null;
        this.relationMoveArmedInputKey = null;
        if (typeof this.renderResults === "function") this.renderResults();
        if (typeof this.refreshRelationConsequenceStrip === "function") this.refreshRelationConsequenceStrip();
      })
      .catch(() => {
        if (generation !== this.relationMoveGeneration || this.stage !== "relation-label") return;
        this.relationMoveCapabilityState = {
          status: "pending",
          code: "failed",
          message: RELATION_MOVE_CAPABILITY_PENDING_MESSAGE,
        };
        if (typeof this.renderResults === "function") this.renderResults();
        if (typeof this.refreshRelationConsequenceStrip === "function") this.refreshRelationConsequenceStrip();
      });
  }

  refreshRelationMoveDependencyIndex(options = {}) {
    try {
      this.relationMoveEstimateStage = this.plugin &&
        typeof this.plugin.buildVaultDependencyStage === "function"
        ? this.plugin.buildVaultDependencyStage({
            filePath: this.filePath,
            content: typeof this.getEditorContent === "function" ? this.getEditorContent() : "",
            parentLines: [],
          })
        : null;
    } catch (_error) {
      this.relationMoveEstimateStage = null;
    }
    const opts = options && typeof options === "object" ? options : {};
    if (opts.invalidate !== false) this.clearRelationMoveConfirmation();
    return this.relationMoveEstimateStage;
  }

  relationMoveStateForLabel(label, closePreview = null) {
    const closeConfig = typeof this.relationCloseLabelsConfig === "function"
      ? this.relationCloseLabelsConfig()
      : null;
    if (!relationCloseMovesDependents(label, closeConfig)) {
      return Object.freeze({ configured: false, effect: "", estimate: null, disabled: false });
    }
    const effect = relationLabelEffectForKey(label, closeConfig);
    const preview = closePreview || this.relationCancelPreviewForLabel(label);
    const linkedFrom = typeof this.isLinkedFromSession === "function" && this.isLinkedFromSession();
    const stageSources = effect === "complete"
      ? (Array.isArray(preview && preview.completes) ? preview.completes : [])
      : (Array.isArray(preview && preview.cancels) ? preview.cancels : []);
    const stageRefs = typeof this.relationStageSourceRefs === "function"
      ? this.relationStageSourceRefs()
      : [];
    const targets = Array.isArray(this.relationLabelTargets) ? this.relationLabelTargets : [];
    const resolved = relationMoveResolveGesture({
      linkedFrom,
      sources: linkedFrom ? stageRefs : stageSources,
      targets,
    });
    const actualSources = resolved.ok ? resolved.sources : [];
    const target = resolved.ok ? resolved.target : null;
    let estimate;
    if (resolved.error === RELATION_MOVE_MULTI_TARGET_MESSAGE) {
      estimate = Object.freeze({
        available: false,
        count: null,
        dependents: Object.freeze([]),
        revision: "multiple-targets",
        reason: "multiple-targets",
      });
    } else if (actualSources.length === 0 && target) {
      estimate = Object.freeze({
        available: true,
        count: 0,
        dependents: Object.freeze([]),
        revision: relationMoveEstimateRevision([], target, []),
        reason: "no-source-close",
      });
    } else {
      estimate = relationMoveEstimateFromStage(
        this.relationMoveEstimateStage,
        actualSources,
        target,
      );
    }
    const capability = this.relationMoveCapabilityState || { status: "unknown" };
    const needsCapability = !(estimate.available === true && estimate.count === 0);
    const refusal = resolved.error || (needsCapability && capability.status !== "ready"
      ? capability.message || RELATION_MOVE_CAPABILITY_PENDING_MESSAGE
      : "");
    const inputKey = JSON.stringify({
      direction: linkedFrom ? "from" : "to",
      sources: actualSources.map((source) => ({
        identity: relationMoveIdentity(source),
        text: String((source && (source.text || source.displayText)) || ""),
        status: String((source && source.status) || ""),
        outcome: String((source && source.outcome) || ""),
        rawLine: String((source && source.rawLine) || ""),
      })),
      target: {
        identity: relationMoveIdentity(target),
        text: String((target && (target.text || target.displayText)) || ""),
        status: String((target && target.status) || ""),
        kind: String((target && (target.kind || target.taskKind)) || ""),
        rawLine: String((target && target.rawLine) || ""),
      },
      label: relationCancelLabelKey(label),
      effect,
      estimate: estimate.revision,
      capability: `${capability.status || "unknown"}:${capability.code || ""}`,
    });
    const stored = this.relationMoveAuthoritativePreview;
    const authoritative = stored && stored.inputKey === inputKey ? stored.summary : null;
    return Object.freeze({
      configured: true,
      effect,
      sources: Object.freeze(actualSources),
      target,
      linkedFrom,
      previousDailyPath: String((this.vaultStage && this.vaultStage.previousDailyPath) || ""),
      estimate,
      capability,
      needsCapability,
      refusal,
      disabled: Boolean(refusal),
      inputKey,
      authoritative,
      confirmNonce: authoritative ? authoritative.nonce : "",
      confirming: Boolean(authoritative && this.relationMoveConfirmNonce === authoritative.nonce &&
        this.relationMoveArmedInputKey === inputKey),
    });
  }

  rememberRelationMovePreview(report, label, closePreview = null) {
    const state = this.relationMoveStateForLabel(label, closePreview);
    if (!state.configured || state.refusal) return null;
    const summary = relationMovePreviewSummary(report, {
      label,
      effect: state.effect,
      sources: state.sources,
      target: state.target,
      direction: state.linkedFrom ? "from" : "to",
      inputKey: state.inputKey,
      capabilityKey: `${state.capability.status}:${state.capability.code || ""}`,
    });
    this.relationMoveAuthoritativePreview = { inputKey: state.inputKey, summary };
    this.relationMoveConfirmNonce = null;
    this.relationMoveArmedInputKey = null;
    return summary;
  }

  armRelationMoveConfirmation(summary, inputKey) {
    if (!summary || !summary.nonce || !inputKey) return false;
    this.relationMoveConfirmNonce = summary.nonce;
    this.relationMoveArmedInputKey = inputKey;
    return true;
  }

  clearRelationMoveConfirmation() {
    this.relationMoveAuthoritativePreview = null;
    this.relationMoveConfirmNonce = null;
    this.relationMoveArmedInputKey = null;
    this.relationMovePendingPicks = null;
    this.relationMovePendingJump = null;
    this.relationMoveGeneration = (this.relationMoveGeneration || 0) + 1;
  }
}
