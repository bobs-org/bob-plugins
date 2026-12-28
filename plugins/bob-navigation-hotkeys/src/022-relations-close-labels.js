// One label policy for LINKS effects. A successor may also hold an agent.
// A close-after overlap drops only the new effect, preserving the older
// lists' own overlap rules (bob-cli task-relations §25).
const RELATIONS_CLOSE_LABELS_LIST_WARNINGS = Object.freeze({
  cancel:
    "invalid relations.cancel_labels in %s: expected a list of relation labels; cancelling nothing",
  complete:
    "invalid relations.complete_labels in %s: expected a list of relation labels; completing nothing",
  successor:
    "invalid relations.successor_labels in %s: expected a list of relation labels; offering nothing",
  merge:
    "invalid relations.merge_labels in %s: expected a list of relation labels; merging nothing",
  closeAfter:
    "invalid relations.close_after_labels in %s: expected a list of relation labels; closing nothing",
  agentWait:
    "invalid relations.agent_wait_labels in %s: expected a list of relation labels; holding nothing",
});

let relationsCloseLabelsConfigCache = {
  key: null,
  value: emptyRelationsCloseLabels(),
};
let relationsCloseLabelsWarnedKey = null;

function emptyRelationsCloseLabels() {
  return Object.freeze({
    cancel: emptyRelationsCancelLabels(),
    complete: emptyRelationsCancelLabels(),
    successor: emptyRelationsCancelLabels(),
    merge: emptyRelationsCancelLabels(),
    agentWait: emptyRelationsCancelLabels(),
    closeAfter: emptyRelationsCancelLabels(),
    warnings: Object.freeze([]),
  });
}

function relationMergeLabelsSet(mergeLabels) {
  return relationCancelLabelsSet(mergeLabels);
}

function relationSuccessorLabelsSet(successorLabels) {
  return relationCancelLabelsSet(successorLabels);
}

function relationLabelEffectForKey(key, closeConfig) {
  const normalized = relationCancelLabelKey(key);
  if (!normalized) return null;
  if (
    closeConfig &&
    closeConfig.cancel &&
    relationCancelLabelsSet(closeConfig.cancel).has(normalized)
  ) {
    return "cancel";
  }
  if (
    closeConfig &&
    closeConfig.complete &&
    relationCancelLabelsSet(closeConfig.complete).has(normalized)
  ) {
    return "complete";
  }
  if (
    closeConfig &&
    closeConfig.successor &&
    relationCancelLabelsSet(closeConfig.successor).has(normalized)
  ) {
    return "successor";
  }
  if (
    closeConfig &&
    closeConfig.merge &&
    relationCancelLabelsSet(closeConfig.merge).has(normalized)
  ) {
    return "merge";
  }
  if (closeConfig?.closeAfter && relationCancelLabelsSet(closeConfig.closeAfter).has(normalized)) {
    return "closeAfter";
  }
  return null;
}

// Whether a label holds its source's agent (`relations.agent_wait_labels`).
// It is no effect kind of its own: the same label may also offer its source.
function relationLabelHoldsAgents(key, closeConfig) {
  const normalized = relationCancelLabelKey(key);
  return Boolean(
    normalized && closeConfig && closeConfig.agentWait &&
      relationCancelLabelsSet(closeConfig.agentWait).has(normalized),
  );
}

function relationSuccessorLabelForInverseKey(key, closeConfig) {
  const normalized = relationCancelLabelKey(key);
  if (!normalized || !closeConfig || !closeConfig.successor) return null;
  const keys = Array.isArray(closeConfig.successor.keys)
    ? closeConfig.successor.keys
    : [];
  const labels = closeConfig.successor.labels &&
      typeof closeConfig.successor.labels === "object"
    ? closeConfig.successor.labels
    : {};
  for (const configuredKey of keys) {
    const configuredLabel = String(labels[configuredKey] || configuredKey || "");
    const inverse = inverseRelationPhrase(configuredLabel);
    if (
      inverse &&
      !inverse.endsWith(" → this") &&
      relationCancelLabelKey(inverse) === normalized
    ) {
      return configuredLabel;
    }
  }
  return null;
}

function resetRelationsCloseLabelsConfigCache() {
  if (typeof resetSharedConfigSnapshotCache === "function") { try { resetSharedConfigSnapshotCache(); } catch (_error) {} }
  relationsCloseLabelsConfigCache = {
    key: null,
    value: emptyRelationsCloseLabels(),
  };
  relationsCloseLabelsWarnedKey = null;
  relationsCancelLabelsConfigCache = {
    key: null,
    value: emptyRelationsCancelLabels(),
  };
  relationsCancelLabelsWarnedKey = null;
}

function emitRelationsCloseLabelWarnings(messages, cacheKey, emit) {
  if (!Array.isArray(messages) || messages.length === 0) return;
  if (cacheKey != null && relationsCloseLabelsWarnedKey === cacheKey) return;
  if (cacheKey != null) relationsCloseLabelsWarnedKey = cacheKey;
  const warn =
    typeof emit === "function"
      ? emit
      : typeof console !== "undefined" && typeof console.warn === "function"
        ? (message) => console.warn(message)
        : null;
  if (warn) for (const message of messages) warn(message);
}

function loadRelationsCloseLabels(options = {}) {
  const empty = emptyRelationsCloseLabels();
  const env =
    options.env ||
    (typeof process !== "undefined" && process.env ? process.env : {});
  const osModule =
    options.osModule === undefined
      ? requireOptionalNodeModule("os")
      : options.osModule;
  const fsModule =
    options.fsModule === undefined
      ? requireOptionalNodeModule("fs")
      : options.fsModule;
  if (!fsModule || typeof fsModule.readFileSync !== "function") {
    relationsCloseLabelsConfigCache = { key: null, value: empty };
    return empty;
  }
  const configPath =
    options.configPath || getBulletPropertyConfigPath({ env, osModule });
  const statKey = blocksLinesConfigStatKey(fsModule, configPath);
  const cacheKey = statKey == null ? null : `${configPath}|${statKey}`;
  if (
    cacheKey != null &&
    relationsCloseLabelsConfigCache.key === cacheKey
  ) {
    return relationsCloseLabelsConfigCache.value;
  }
  const store = (value) => {
    relationsCloseLabelsConfigCache = { key: cacheKey, value };
    return value;
  };

  let rawConfig = null;
  let config = null;
  let sharedUsed = false;
  if (typeof sharedConfigSnapshot === "function") {
    try {
      const parseOpt = options.parseYaml === undefined ? parseYaml : options.parseYaml;
      const snapshot = sharedConfigSnapshot({ configPath, env, osModule, fsModule, parseYaml: typeof parseOpt === "function" ? parseOpt : null });
      if (snapshot && snapshot.status === "ok" && typeof snapshot.raw === "string") {
        rawConfig = snapshot.raw;
        config = snapshot.parsed;
        sharedUsed = true;
      } else if (snapshot && (snapshot.status === "missing" || snapshot.status === "invalid" || snapshot.status === "unreadable" || snapshot.status === "unstable" || snapshot.status === "unavailable")) {
        return store(empty);
      }
    } catch (_error) {}
  }
  if (!sharedUsed) {
    try {
      rawConfig = fsModule.readFileSync(configPath, "utf8");
    } catch (_error) {
      return store(empty);
    }
    const parse = options.parseYaml === undefined ? parseYaml : options.parseYaml;
    if (typeof parse !== "function") return store(empty);
    try {
      config = parse(rawConfig);
    } catch (_error) {
      return store(empty);
    }
  }

  const relations = config && config.relations;
  const warnings = [];
  const parseList = (kind) => {
    const field = kind === "agentWait" ? "agent_wait_labels"
      : kind === "closeAfter" ? "close_after_labels" : `${kind}_labels`;
    const allowDependents = kind === "cancel" || kind === "complete";
    const value = relations && relations[field];
    if (value === undefined || value === null) {
      return freezeRelationsCancelLabels([], {}, []);
    }
    if (!Array.isArray(value)) {
      warnings.push(
        RELATIONS_CLOSE_LABELS_LIST_WARNINGS[kind].replace("%s", configPath),
      );
      return freezeRelationsCancelLabels([], {}, []);
    }
    const keys = [];
    const labels = {};
    const moving = [];
    const seen = new Map();
    for (let index = 0; index < value.length; index += 1) {
      const entry = value[index];
      const entryIndex = index + 1;
      const warnInvalid = (reason) => {
        warnings.push(
          `invalid relations.${field}[${entryIndex}] in ${configPath}: ${reason}; skipping (link only)`,
        );
      };
      let rawLabel = null;
      let dependents = "free";
      if (typeof entry === "string") {
        rawLabel = entry;
      } else if (entry && typeof entry === "object" && !Array.isArray(entry)) {
        const entryKeys = Object.keys(entry);
        let badReason = null;
        for (const entryKey of entryKeys) {
          if (entryKey === "label") continue;
          if (entryKey === "dependents") {
            if (!allowDependents) {
              badReason = `dependents is not accepted on ${field}`;
              break;
            }
            continue;
          }
          badReason = `unknown key "${entryKey}"`;
          break;
        }
        if (badReason) {
          warnInvalid(badReason);
          continue;
        }
        if (!Object.prototype.hasOwnProperty.call(entry, "label")) {
          warnInvalid("missing label");
          continue;
        }
        if (typeof entry.label !== "string") {
          warnInvalid("illegal label");
          continue;
        }
        rawLabel = entry.label;
        if (allowDependents && Object.prototype.hasOwnProperty.call(entry, "dependents")) {
          const dependentsValue = entry.dependents;
          if (dependentsValue !== "free" && dependentsValue !== "move") {
            warnInvalid("dependents must be free or move");
            continue;
          }
          dependents = dependentsValue;
        }
      } else {
        warnInvalid("expected a label string or mapping");
        continue;
      }
      const normalized = normalizeRelationLabel(rawLabel);
      if (!normalized) {
        warnInvalid("illegal label");
        continue;
      }
      const key = relationCancelLabelKey(normalized);
      if (!key) {
        warnInvalid("illegal label");
        continue;
      }
      if (kind === "closeAfter" && (key === "recurred from" || key === "recurred to")) {
        warnInvalid("reserved for recurring tasks");
        continue;
      }
      if (seen.has(key)) {
        const previous = seen.get(key);
        if (previous !== dependents) {
          warnings.push(
            `relations.${field}: “${labels[key]}” lists dependents more than once in ${configPath}; using the first (${previous})`,
          );
        }
        continue;
      }
      seen.set(key, dependents);
      keys.push(key);
      labels[key] = normalized;
      if (allowDependents && dependents === "move") moving.push(key);
    }
    return freezeRelationsCancelLabels(keys, labels, moving);
  };

  let cancel = parseList("cancel");
  let complete = parseList("complete");
  let successor = parseList("successor");
  let merge = parseList("merge");
  let agentWait = parseList("agentWait");
  // A label may offer its source and hold its agent too. Every other pair
  // of lists would give it two effects, so it gets none.
  const offersAndHolds = (key) =>
    successor.keys.includes(key) && agentWait.keys.includes(key) &&
    ![cancel, complete, merge].some((list) => list.keys.includes(key));
  const countIn = (key) =>
    [cancel, complete, successor, merge, agentWait]
      .filter((list) => list.keys.includes(key)).length;
  const overlap = [...new Set([
    ...cancel.keys, ...complete.keys, ...successor.keys, ...merge.keys, ...agentWait.keys,
  ])].filter((key) => countIn(key) > 1 && !offersAndHolds(key));
  const after = parseList("closeAfter");
  const retained = after.keys.filter((key) => {
    if (!countIn(key)) return true;
    if (!overlap.includes(key)) {
      warnings.push(`relations: “${after.labels[key]}” already has an effect in ${configPath}; skipping it in close_after_labels`);
    }
    return false;
  });
  const closeAfter = freezeRelationsCancelLabels(
    retained, Object.fromEntries(retained.map((key) => [key, after.labels[key]])), [],
  );
  if (overlap.length > 0) {
    const cancelKeys = cancel.keys.filter((key) => !overlap.includes(key));
    const completeKeys = complete.keys.filter((key) => !overlap.includes(key));
    const successorKeys = successor.keys.filter((key) => !overlap.includes(key));
    const mergeKeys = merge.keys.filter((key) => !overlap.includes(key));
    const agentWaitKeys = agentWait.keys.filter((key) => !overlap.includes(key));
    for (const key of overlap) {
      // Mirror `task_merge::overlapping_effect_keys`: a merge-involved
      // overlap names merge_labels; a bare cancel+complete overlap keeps
      // its legacy "closes nothing" copy; anything else names the three
      // legacy lists.
      const mergeInvolved = merge.keys.includes(key);
      if (agentWait.keys.includes(key)) {
        const holders = [
          ["cancel_labels", cancel],
          ["complete_labels", complete],
          ["successor_labels", successor],
          ["merge_labels", merge],
        ].filter(([, list]) => list.keys.includes(key));
        warnings.push(
          `relations: “${holders[0][1].labels[key]}” is in agent_wait_labels and also in ${holders.map(([name]) => name).join(", ")} in ${configPath}; it has no effect`,
        );
      } else if (mergeInvolved) {
        const label = merge.labels[key] || successor.labels[key] ||
          cancel.labels[key] || complete.labels[key] || key;
        warnings.push(
          `relations: “${label}” is in merge_labels and another effect list in ${configPath}; it has no effect`,
        );
      } else if (
        successor.keys.includes(key) ||
        !(cancel.keys.includes(key) && complete.keys.includes(key))
      ) {
        const label = successor.labels[key] || cancel.labels[key] ||
          complete.labels[key] || key;
        warnings.push(
          `relations: “${label}” is in more than one of cancel_labels, complete_labels, successor_labels in ${configPath}; it has no effect`,
        );
      } else {
        const label = cancel.labels[key] || complete.labels[key] || key;
        warnings.push(
          `relations: “${label}” is in both cancel_labels and complete_labels in ${configPath}; it closes nothing`,
        );
      }
    }
    const filterMoving = (list, keptKeys) => (Array.isArray(list.moving) ? list.moving.filter((key) => keptKeys.includes(key)) : []);
    cancel = freezeRelationsCancelLabels(
      cancelKeys,
      Object.fromEntries(cancelKeys.map((key) => [key, cancel.labels[key]])),
      filterMoving(cancel, cancelKeys),
    );
    complete = freezeRelationsCancelLabels(
      completeKeys,
      Object.fromEntries(completeKeys.map((key) => [key, complete.labels[key]])),
      filterMoving(complete, completeKeys),
    );
    successor = freezeRelationsCancelLabels(
      successorKeys,
      Object.fromEntries(successorKeys.map((key) => [key, successor.labels[key]])),
      filterMoving(successor, successorKeys),
    );
    merge = freezeRelationsCancelLabels(
      mergeKeys,
      Object.fromEntries(mergeKeys.map((key) => [key, merge.labels[key]])),
      filterMoving(merge, mergeKeys),
    );
    agentWait = freezeRelationsCancelLabels(
      agentWaitKeys,
      Object.fromEntries(agentWaitKeys.map((key) => [key, agentWait.labels[key]])),
      [],
    );
  }
  emitRelationsCloseLabelWarnings(warnings, cacheKey, options.warn);
  return store(
    Object.freeze({
      cancel,
      complete,
      successor,
      merge,
      agentWait,
      closeAfter,
      warnings: Object.freeze(warnings.slice()),
    }),
  );
}
