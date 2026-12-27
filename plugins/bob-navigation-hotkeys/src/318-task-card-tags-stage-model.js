function taskCardTagsFilterRank(row, query) {
  const q = taskCardTagsKey(query).trim();
  if (!q) return 0;
  if (row.accelerator && taskCardTagsKey(row.accelerator) === q) return 0;
  const name = taskCardTagsKey(row.name);
  if (name === q) return 1;
  if (name.startsWith(q)) return 2;
  const segments = name.split(/[_\-/]/);
  if (segments.some((segment) => segment.startsWith(q))) return 3;
  if (name.includes(q)) return 4;
  return Infinity;
}

function taskCardTagsFilteredRows(rows, query) {
  const q = String(query == null ? "" : query).trim();
  if (!q) return rows.slice();
  return rows
    .map((row, index) => ({ row, index, rank: taskCardTagsFilterRank(row, q) }))
    .filter((entry) => Number.isFinite(entry.rank))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.row);
}

function taskCardTagsBuildModel(input, state) {
  const source = input && typeof input === "object" ? input : {};
  const report = taskCardTagsReport(source);
  const catalogRows = taskCardTagsRows(report);
  const catalog = taskCardTagsTwinCatalog(catalogRows);
  const targets = (Array.isArray(source.targets) ? source.targets : [])
    .map(taskCardTagsNormalizeTarget);
  const preparedInput = { ...source, _catalog: catalog, _targets: targets };
  const closedTargets = targets.filter((target) => target.closed).map((target) => ({
    path: target.path,
    line: target.line,
    reason: "Closed tasks keep their tag history",
  }));
  const available = targets.length > 0 && closedTargets.length === 0;
  const unavailableReason = targets.length === 0
    ? "No task targets"
    : closedTargets.length > 0
      ? "Closed tasks keep their tag history"
      : null;
  const foreignTags = taskCardTagsBuildForeignStrip(targets, catalog);
  const listedOrPresent = catalogRows.filter((row) => row.listed || targets.some(
    (target) => !target.closed && taskCardTagsTargetHasRow(target, row, catalog),
  ));
  const ghosted = taskCardTagsGhostRows(listedOrPresent, targets.filter((target) => !target.closed), preparedInput, catalog);
  const liveTargets = targets.filter((target) => !target.closed);
  const rows = ghosted.map((row) => {
    const baseCount = liveTargets.filter((target) => taskCardTagsTargetHasRow(target, row, catalog)).length;
    const draftCount = liveTargets.filter((target) => taskCardTagsWanted(state, target, row, catalog)).length;
    const reason = !available
      ? unavailableReason
      : taskCardTagsRowReason(row, liveTargets, state, catalog);
    const canAct = liveTargets.some((target) => {
      const present = taskCardTagsWanted(state, target, row, catalog);
      return !taskCardTagsChangeRefusal(target, row, !present);
    });
    const disabled = !available || !canAct;
    const stateName = disabled ? "disabled" : draftCount === 0 ? "none" : draftCount === liveTargets.length ? "present" : "mixed";
    const annotation = available
      ? taskCardTagsRowAnnotation(row, baseCount, draftCount, liveTargets.length, ghosted, liveTargets, catalog, state)
      : "";
    return Object.freeze({
      ...row,
      state: stateName,
      presentCount: baseCount,
      draftPresentCount: draftCount,
      targetCount: liveTargets.length,
      disabledReason: reason,
      annotation,
    });
  });
  const { plan: tagPlan, refusals } = taskCardTagsPlanEdits(preparedInput, listedOrPresent, targets, catalog, state);
  const plan = taskCardTagsArmEdits(tagPlan, targets, source.arming);
  const diffChips = taskCardTagsBuildDiffChips(listedOrPresent, liveTargets, catalog, state);
  const previewTarget = plan.find((entry) => !entry.refusal && entry.before !== entry.after) || plan[0] || null;
  let linePreview = null;
  if (previewTarget) {
    const ranges = taskCardTagsDiffRanges(previewTarget.before, previewTarget.after);
    linePreview = {
      text: previewTarget.after,
      inserted: ranges.inserted,
      removed: ranges.removed,
      ...(previewTarget.arming
        ? { segments: taskCardTagsWordSegments(previewTarget.before, previewTarget.after) } : {}),
      targetCount: targets.length,
      moreCount: Math.max(0, targets.length - 1),
      moreLabel: targets.length > 1 ? `+${targets.length - 1} more` : null,
    };
  }
  const resolvesWalk = available && taskCardTagsResolveReview(preparedInput, plan);
  const consequences = available
    ? taskCardTagsConsequenceClauses(listedOrPresent, liveTargets, catalog, state, resolvesWalk, preparedInput,
        plan.flatMap(({ arming }) => (arming ? [arming] : [])))
    : [];
  const addAgentTargets = new Set();
  for (const edit of plan) {
    if (edit.refusal || edit.before === edit.after) continue;
    const before = taskCardTagsLineTags({ rawLine: edit.before }, catalog);
    const after = taskCardTagsLineTags({ rawLine: edit.after }, catalog);
    const beforeNames = new Set((before.present || [])
      .filter((entry) => catalogRows.some((candidate) => candidate.group === "agent" && taskCardTagsKey(candidate.name) === taskCardTagsKey(entry.name)))
      .map((entry) => taskCardTagsKey(entry.name)));
    if ((after.present || []).some((entry) =>
      catalogRows.some((candidate) => candidate.group === "agent" && taskCardTagsKey(candidate.name) === taskCardTagsKey(entry.name)) &&
      !beforeNames.has(taskCardTagsKey(entry.name)),
    )) addAgentTargets.add(edit.targetIndex);
  }
  const addAgentCount = addAgentTargets.size;
  const confirmArmed = addAgentCount >= 2;
  const requestedSkips = state.skips.map((entry) => {
    const target = targets[entry.targetIndex];
    return target ? { path: target.path, line: target.line, tag: entry.tag, reason: entry.reason } : null;
  }).filter(Boolean);
  const skipList = [
    ...plan.flatMap((edit) => [
      ...(edit.skippedChanges || []).map((entry) => ({ path: edit.path, line: edit.line, tag: entry.tag, reason: entry.reason })),
      ...(edit.refusal ? [{ path: edit.path, line: edit.line, tag: null, reason: edit.refusal }] : []),
    ]),
    ...requestedSkips,
  ].filter((entry, index, all) => all.findIndex((candidate) =>
    candidate.path === entry.path && candidate.line === entry.line && candidate.tag === entry.tag && candidate.reason === entry.reason,
  ) === index);
  const changeCount = diffChips.reduce((total, chip) => total + Math.max(1, chip.targetCount), 0);
  const modelState = taskCardTagsCopyState(state);
  const previewDiffs = linePreview ? {
    inserted: linePreview.inserted,
    removed: linePreview.removed,
  } : { inserted: [], removed: [] };
  return Object.freeze({
    available,
    unavailableReason,
    query: modelState.query,
    targetCount: targets.length,
    eligibleTargetCount: liveTargets.length,
    skippedTargets: Object.freeze(closedTargets),
    skipList: Object.freeze(skipList.map((entry) => Object.freeze(entry))),
    rows: Object.freeze(rows),
    filteredRows: Object.freeze(taskCardTagsFilteredRows(rows, modelState.query)),
    foreignTags: Object.freeze(foreignTags.map((entry) => Object.freeze(entry))),
    diffChips: Object.freeze(diffChips),
    consequences: Object.freeze(consequences),
    changeCount,
    hint: changeCount ? `↵ apply ${changeCount} changes` : "nothing to apply",
    linePreview: linePreview && Object.freeze(linePreview),
    previewDiffs: Object.freeze(previewDiffs),
    editPlan: Object.freeze(plan.map((entry) => Object.freeze(entry))),
    refusals: Object.freeze(refusals.map((entry) => Object.freeze(entry))),
    resolvesWalk,
    confirmArmed,
    lastAction: modelState.lastAction,
    overtype: modelState.overtype,
    _input: source,
    _catalog: catalog,
    _catalogRows: catalogRows,
    _targets: targets,
    _state: modelState,
  });
}

function buildTaskCardTagsStageModel(input) {
  return taskCardTagsBuildModel(input || {}, taskCardTagsCopyState(input && input.state));
}

function taskCardTagsRow(model, name) {
  const key = taskCardTagsKey(name);
  return model && Array.isArray(model._catalogRows)
    ? model._catalogRows.find((row) => taskCardTagsKey(row.name) === key) || null
    : null;
}

function taskCardTagsRestoreMixedSnapshot(state, snapshot) {
  const changedKeys = new Set(snapshot.keys || []);
  const snapshotByKey = new Map(snapshot.draft.map((entry) => [`${entry.targetIndex}:${entry.key}`, entry]));
  for (const composite of changedKeys) {
    const [indexText, tagKey] = composite.split(":");
    const targetIndex = Number(indexText);
    const previous = snapshotByKey.get(composite);
    const currentIndex = state.draft.findIndex((entry) => entry.targetIndex === targetIndex && entry.key === tagKey);
    if (previous) {
      if (currentIndex >= 0) state.draft[currentIndex] = { ...previous };
      else state.draft.push({ ...previous });
    } else if (currentIndex >= 0) {
      state.draft.splice(currentIndex, 1);
    }
  }
  state.skips = state.skips.filter((entry) => !changedKeys.has(`${entry.targetIndex}:${entry.key}`));
  state.skips.push(...snapshot.skips.map((entry) => ({ ...entry })));
}

function taskCardTagsClearCycleGroup(state, row, rows) {
  for (const candidate of rows || []) {
    if ((row.group && candidate.group === row.group) || (!row.group && taskCardTagsKey(candidate.name) === taskCardTagsKey(row.name))) {
      if (taskCardTagsKey(candidate.name) !== taskCardTagsKey(row.name)) {
        delete state.mixedSteps[taskCardTagsKey(candidate.name)];
        delete state.mixedSnapshots[taskCardTagsKey(candidate.name)];
      }
    }
  }
}

function taskCardTagsRecordSkip(state, target, row, desired, reason) {
  const key = `${target.index}:${taskCardTagsKey(row.name)}`;
  state.skips = state.skips.filter((entry) => `${entry.targetIndex}:${entry.key}` !== key);
  state.skips.push({ targetIndex: target.index, key: taskCardTagsKey(row.name), name: row.name, tag: row.tag, desired, reason });
}

function taskCardTagsApplyDesired(model, row, desired, state) {
  const targets = model._targets;
  const catalog = model._catalog;
  for (const target of targets) {
    state.skips = state.skips.filter((entry) => !(entry.targetIndex === target.index && entry.key === taskCardTagsKey(row.name)));
    if (target.closed) {
      taskCardTagsRecordSkip(state, target, row, desired, "Closed tasks keep their tag history");
      continue;
    }
    const current = taskCardTagsWanted(state, target, row, catalog);
    if (current === desired) continue;
    const refusal = taskCardTagsChangeRefusal(target, row, desired);
    if (refusal) {
      taskCardTagsRecordSkip(state, target, row, desired, refusal);
      continue;
    }
    state.skips = state.skips.filter((entry) => !(entry.targetIndex === target.index && entry.key === taskCardTagsKey(row.name)));
    taskCardTagsSetWanted(state, target, row, catalog, desired);
    if (desired && row.group) {
      for (const peer of model._catalogRows) {
        if (peer.group !== row.group || taskCardTagsKey(peer.name) === taskCardTagsKey(row.name)) continue;
        if (!taskCardTagsWanted(state, target, peer, catalog)) continue;
        taskCardTagsSetWanted(state, target, peer, catalog, false);
      }
    }
  }
}

function taskCardTagsToggleRow(model, name) {
  const row = taskCardTagsRow(model, name);
  if (!model || !row) return model;
  const state = taskCardTagsCopyState(model._state);
  state.overtype = null;
  state.query = "";
  state.lastAction = null;
  if (!model.available) {
    state.lastAction = { kind: "disabled", name: row.name, reason: model.unavailableReason };
    return taskCardTagsBuildModel(model._input, state);
  }
  const liveTargets = model._targets.filter((target) => !target.closed);
  const baselineCount = liveTargets.filter((target) => taskCardTagsTargetHasRow(target, row, model._catalog)).length;
  const draftCount = liveTargets.filter((target) => taskCardTagsWanted(state, target, row, model._catalog)).length;
  const key = taskCardTagsKey(row.name);
  let desired;
  const step = state.mixedSteps[key] || 0;
  if (liveTargets.length > 1 && baselineCount > 0 && baselineCount < liveTargets.length) {
    if (step === 0) {
      const affectedRows = model._catalogRows.filter((candidate) =>
        candidate.name === row.name || (row.group && candidate.group === row.group),
      );
      const keys = [];
      for (const target of liveTargets) {
        for (const affected of affectedRows) keys.push(`${target.index}:${taskCardTagsKey(affected.name)}`);
      }
      state.mixedSnapshots[key] = {
        draft: taskCardTagsCopyDraft(state.draft),
        skips: state.skips
          .filter((entry) => keys.includes(`${entry.targetIndex}:${entry.key}`))
          .map((entry) => ({ ...entry })),
        keys,
      };
      desired = true;
      state.mixedSteps[key] = 1;
    } else if (step === 1) {
      desired = false;
      state.mixedSteps[key] = 2;
    } else {
      const snapshot = state.mixedSnapshots[key];
      if (snapshot) taskCardTagsRestoreMixedSnapshot(state, snapshot);
      delete state.mixedSteps[key];
      delete state.mixedSnapshots[key];
      state.lastAction = { kind: "leave-as-is", name: row.name };
      return taskCardTagsBuildModel(model._input, state);
    }
  } else {
    desired = draftCount === 0;
  }
  taskCardTagsClearCycleGroup(state, row, model._catalogRows);
  taskCardTagsApplyDesired(model, row, desired, state);
  state.lastAction = { kind: desired ? "add" : "remove", name: row.name };
  return taskCardTagsBuildModel(model._input, state);
}

function taskCardTagsClearDraft(model) {
  if (!model) return model;
  const state = taskCardTagsCopyState(model._state);
  state.draft = [];
  state.skips = [];
  state.mixedSteps = {};
  state.mixedSnapshots = {};
  state.overtype = null;
  state.query = "";
  state.lastAction = { kind: "clear" };
  return taskCardTagsBuildModel(model._input, state);
}

function taskCardTagsClearAllPresent(model) {
  if (!model || !model.available) return model;
  const initial = taskCardTagsCopyState(model._state);
  initial.mixedSteps = {};
  initial.mixedSnapshots = {};
  let current = taskCardTagsBuildModel(model._input, initial);
  for (const row of model.rows) {
    if (!row.listed && row.presentCount === 0) continue;
    const hasAny = current._targets.some((target) => !target.closed && taskCardTagsWanted(current._state, target, row, current._catalog));
    if (hasAny) {
      const state = taskCardTagsCopyState(current._state);
      taskCardTagsApplyDesired(current, row, false, state);
      current = taskCardTagsBuildModel(current._input, state);
    }
  }
  const state = taskCardTagsCopyState(current._state);
  state.lastAction = { kind: "clear-present" };
  return taskCardTagsBuildModel(current._input, state);
}

function taskCardTagsQuery(model, query) {
  if (!model) return model;
  const state = taskCardTagsCopyState(model._state);
  state.query = String(query == null ? "" : query);
  state.overtype = null;
  state.lastAction = null;
  return taskCardTagsBuildModel(model._input, state);
}

function taskCardTagsAcceleratorRow(model, key) {
  if (key === "g" && taskCardTagsGFree(model._catalogRows)) {
    return model.rows.find((row) => row.name === "agent");
  }
  return model._catalogRows.find((row) => row.accelerator && taskCardTagsKey(row.accelerator) === key);
}

function taskCardTagsResolveTypedQuery(model, query) {
  if (!model) return { model, kind: "filter", rows: [] };
  const value = String(query == null ? "" : query);
  const key = taskCardTagsKey(value.trim());
  const row = taskCardTagsAcceleratorRow(model, key);
  if (row) {
    const currentRow = model.rows.find((candidate) => taskCardTagsKey(candidate.name) === taskCardTagsKey(row.name)) || taskCardTagsRow(model, row.name);
    if (!model.available || currentRow.state === "disabled") {
      const state = taskCardTagsCopyState(model._state);
      state.query = "";
      state.overtype = null;
      state.lastAction = { kind: "disabled-accelerator", name: row.name, reason: currentRow.disabledReason || model.unavailableReason };
      const next = taskCardTagsBuildModel(model._input, state);
      return { model: next, kind: "disabled-accelerator", row: currentRow, reason: state.lastAction.reason, flash: row.name, absorbed: false };
    }
    const priorDraft = taskCardTagsCopyDraft(model._state.draft);
    const next = taskCardTagsToggleRow(model, row.name);
    const state = taskCardTagsCopyState(next._state);
    const canOvertype = key.length > 0 && taskCardTagsKey(row.name).startsWith(key);
    state.overtype = canOvertype
      ? { typed: key, rootName: row.name, baseDraft: priorDraft }
      : null;
    const resolved = taskCardTagsBuildModel(model._input, state);
    return { model: resolved, kind: "toggle", row: taskCardTagsRow(resolved, row.name), flash: row.name, clearQuery: true, absorbed: false };
  }
  const next = taskCardTagsQuery(model, value);
  return { model: next, kind: "filter", rows: next.filteredRows, query: next.query };
}

function taskCardTagsTypeKey(model, key) {
  if (!model || typeof key !== "string" || key.length !== 1 || !/^[A-Za-z0-9_\-/]$/.test(key)) {
    return { model, kind: "ignored", absorbed: false };
  }
  const state = taskCardTagsCopyState(model._state);
  const lower = taskCardTagsKey(key);
  if (state.overtype) {
    const typed = state.overtype.typed + lower;
    const candidates = model._catalogRows.filter((row) => taskCardTagsKey(row.name).startsWith(typed));
    if (candidates.length > 0) {
      const exact = candidates.find((row) => taskCardTagsKey(row.name) === typed);
      if (exact && taskCardTagsKey(exact.name) !== taskCardTagsKey(state.overtype.rootName)) {
        state.draft = taskCardTagsCopyDraft(state.overtype.baseDraft);
        state.skips = state.skips.filter((entry) => taskCardTagsKey(entry.name) !== taskCardTagsKey(state.overtype.rootName));
        const base = taskCardTagsBuildModel(model._input, state);
        const toggled = taskCardTagsToggleRow(base, exact.name);
        const redirected = taskCardTagsCopyState(toggled._state);
        redirected.overtype = { ...state.overtype, typed, rootName: exact.name };
        return { model: taskCardTagsBuildModel(model._input, redirected), kind: "toggle", row: exact, flash: exact.name, clearQuery: true, absorbed: true };
      }
      state.overtype.typed = typed;
      state.query = "";
      state.lastAction = { kind: "overtype", name: state.overtype.rootName };
      return { model: taskCardTagsBuildModel(model._input, state), kind: "overtype", absorbed: true };
    }
    state.overtype = null;
  }
  const query = state.query + key;
  const exactAccelerator = taskCardTagsAcceleratorRow(model, taskCardTagsKey(query));
  if (exactAccelerator) {
    const resolved = taskCardTagsResolveTypedQuery(taskCardTagsBuildModel(model._input, state), query);
    return { ...resolved, absorbed: false };
  }
  state.query = query;
  state.lastAction = null;
  const next = taskCardTagsBuildModel(model._input, state);
  return { model: next, kind: "filter", rows: next.filteredRows, query, absorbed: false };
}

function taskCardTagsStageItem(row) {
  return Object.freeze({
    key: `tag-${taskCardTagsKey(row.name)}`,
    tagName: row.name,
    tag: row.tag,
    title: row.tag,
    detail: row.description,
    searchText: `${row.tag} ${row.name} ${row.description}`,
    accelerator: row.accelerator,
    hue: row.hue,
    group: row.group,
    state: row.state,
    ghost: row.ghost,
    ghostSource: row.ghostSource,
    presentCount: row.presentCount,
    draftPresentCount: row.draftPresentCount,
    disabledReason: row.disabledReason,
    annotation: row.annotation,
  });
}

