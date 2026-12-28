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

const RELATION_LABEL_FORBIDDEN_RE = /[\[\]()"\\|•*~\u0000-\u001f\u007f-\u009f]/u;
const RELATION_SUCCESSOR_INVERSE_NAMED_PAIRS = Object.freeze({
  "duplicate of": "duplicated by",
  "follow-up of": "followed up by",
  "merged into": "merged from",
  "split from": "split into",
  "starts after": "starts before",
});

let relationSuccessorLabelsCache = {
  key: null,
  value: emptyRelationCloseLabels(),
};
let relationSuccessorLabelsWarnedKey = null;

function relationLabelIsReservedStart(value) {
  const text = String(value || "");
  if (!text) return false;
  try {
    return Array.from(text)[0] === "💬";
  } catch (_error) {
    return text.codePointAt(0) === 0x1f4ac;
  }
}

function normalizeRelationLabel(value) {
  if (typeof value !== "string") return null;
  const label = String(value || "")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/:$/, "")
    .trim();
  const length = Array.from(label).length;
  if (
    length < 1 ||
    length > 40 ||
    RELATION_LABEL_FORBIDDEN_RE.test(label) ||
    /^[·,]/u.test(label) ||
    relationLabelIsReservedStart(label)
  ) {
    return null;
  }
  return label;
}

function normalizeRelationReaderLabel(value) {
  const label = String(value || "")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/:$/, "")
    .trim();
  if (!label || RELATION_LABEL_FORBIDDEN_RE.test(label) || /^[·,]/u.test(label)) {
    return null;
  }
  return label;
}

function relationLabelKey(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/gu, " ")
    .replace(/:$/u, "")
    .trim()
    .toLowerCase();
}

function relationCancelLabelKey(value) {
  return relationLabelKey(value);
}

function emptyRelationLabelList() {
  return Object.freeze({
    keys: Object.freeze([]),
    labels: Object.freeze({}),
    moving: Object.freeze([]),
  });
}

function emptyRelationCloseLabels() {
  return Object.freeze({
    cancel: emptyRelationLabelList(),
    complete: emptyRelationLabelList(),
    successor: emptyRelationLabelList(),
    merge: emptyRelationLabelList(),
    agentWait: emptyRelationLabelList(),
    closeAfter: emptyRelationLabelList(),
    warnings: Object.freeze([]),
  });
}

function freezeRelationLabelList(keys, labels, moving) {
  const movingKeys = Array.isArray(moving) ? moving.slice() : [];
  return Object.freeze({
    keys: Object.freeze(keys.slice()),
    labels: Object.freeze({ ...labels }),
    moving: Object.freeze(movingKeys),
  });
}

function relationCloseMovesDependents(key, closeConfig) {
  const normalized = relationLabelKey(key);
  if (!normalized || !closeConfig) return false;
  const inMoving = (list) => {
    if (!list) return false;
    if (Array.isArray(list.moving)) return list.moving.includes(normalized);
    return false;
  };
  return inMoving(closeConfig.cancel) || inMoving(closeConfig.complete);
}

function relationLabelListSet(list) {
  if (!list) return new Set();
  if (list instanceof Set) return list;
  if (Array.isArray(list)) {
    return new Set(list.map((entry) => relationLabelKey(entry)).filter(Boolean));
  }
  if (Array.isArray(list.keys)) {
    return new Set(list.keys.map((entry) => relationLabelKey(entry)).filter(Boolean));
  }
  return new Set();
}

function relationLabelEffectForKey(key, closeConfig) {
  const normalized = relationLabelKey(key);
  if (!normalized) return null;
  if (closeConfig && closeConfig.cancel && relationLabelListSet(closeConfig.cancel).has(normalized)) {
    return "cancel";
  }
  if (
    closeConfig && closeConfig.complete &&
    relationLabelListSet(closeConfig.complete).has(normalized)
  ) {
    return "complete";
  }
  if (
    closeConfig && closeConfig.successor &&
    relationLabelListSet(closeConfig.successor).has(normalized)
  ) {
    return "successor";
  }
  if (
    closeConfig && closeConfig.merge &&
    relationLabelListSet(closeConfig.merge).has(normalized)
  ) {
    return "merge";
  }
  if (closeConfig?.closeAfter && relationLabelListSet(closeConfig.closeAfter).has(normalized)) {
    return "closeAfter";
  }
  return null;
}

function relationInverseForLabel(label) {
  const key = relationLabelKey(label);
  if (!key) return null;
  if (Object.prototype.hasOwnProperty.call(RELATION_SUCCESSOR_INVERSE_NAMED_PAIRS, key)) {
    return RELATION_SUCCESSOR_INVERSE_NAMED_PAIRS[key];
  }
  return null;
}

// Whether a label holds its source's agent (`relations.agent_wait_labels`).
// It is no effect kind of its own: the same label may also offer its source.
function relationLabelHoldsAgents(key, closeConfig) {
  const normalized = relationLabelKey(key);
  return Boolean(
    normalized && closeConfig && closeConfig.agentWait &&
      relationLabelListSet(closeConfig.agentWait).has(normalized),
  );
}

function relationSuccessorLabelForInverseKey(key, closeConfig) {
  const normalized = relationLabelKey(key);
  if (!normalized || !closeConfig || !closeConfig.successor) return null;
  const keys = Array.isArray(closeConfig.successor.keys) ? closeConfig.successor.keys : [];
  const labels = closeConfig.successor.labels && typeof closeConfig.successor.labels === "object"
    ? closeConfig.successor.labels
    : {};
  for (const configuredKey of keys) {
    const configuredLabel = String(labels[configuredKey] || configuredKey || "");
    const inverse = relationInverseForLabel(configuredLabel);
    if (inverse && relationLabelKey(inverse) === normalized) {
      return configuredLabel;
    }
  }
  return null;
}

function resetRelationSuccessorLabelsCache() {
  relationSuccessorLabelsCache = { key: null, value: emptyRelationCloseLabels() };
  relationSuccessorLabelsWarnedKey = null;
  if (typeof resetSharedConfigSnapshotCache === "function") { try { resetSharedConfigSnapshotCache(); } catch (_error) {} }
}

function emitRelationSuccessorLabelWarnings(messages, cacheKey, emit) {
  if (!Array.isArray(messages) || messages.length === 0) return;
  if (cacheKey != null && relationSuccessorLabelsWarnedKey === cacheKey) return;
  if (cacheKey != null) relationSuccessorLabelsWarnedKey = cacheKey;
  const warn = typeof emit === "function"
    ? emit
    : typeof console !== "undefined" && typeof console.warn === "function"
      ? (message) => console.warn(message)
      : null;
  if (warn) for (const message of messages) warn(message);
}

function loadRelationSuccessorLabels(options = {}) {
  const empty = emptyRelationCloseLabels();
  const env = options.env ||
    (typeof process !== "undefined" && process.env ? process.env : {});
  const osModule = options.osModule === undefined
    ? successorRequireOptionalNodeModule("os")
    : options.osModule;
  const fsModule = options.fsModule === undefined
    ? successorRequireOptionalNodeModule("fs")
    : options.fsModule;
  if (!fsModule || typeof fsModule.readFileSync !== "function") {
    relationSuccessorLabelsCache = { key: null, value: empty };
    return empty;
  }
  const configPath = options.configPath || successorPlanConfigPath({ env, osModule });
  const statKey = successorConfigStatKey(fsModule, configPath);
  const cacheKey = statKey == null ? null : `${configPath}|${statKey}`;
  if (cacheKey != null && relationSuccessorLabelsCache.key === cacheKey) {
    return relationSuccessorLabelsCache.value;
  }
  const store = (value) => {
    relationSuccessorLabelsCache = { key: cacheKey, value };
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
      return freezeRelationLabelList([], {}, []);
    }
    if (!Array.isArray(value)) {
      warnings.push(RELATIONS_CLOSE_LABELS_LIST_WARNINGS[kind].replace("%s", configPath));
      return freezeRelationLabelList([], {}, []);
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
      const key = relationLabelKey(normalized);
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
    return freezeRelationLabelList(keys, labels, moving);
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
  const closeAfter = freezeRelationLabelList(
    retained, Object.fromEntries(retained.map((key) => [key, after.labels[key]])), [],
  );
  if (overlap.length > 0) {
    const cancelKeys = cancel.keys.filter((key) => !overlap.includes(key));
    const completeKeys = complete.keys.filter((key) => !overlap.includes(key));
    const successorKeys = successor.keys.filter((key) => !overlap.includes(key));
    const mergeKeys = merge.keys.filter((key) => !overlap.includes(key));
    const agentWaitKeys = agentWait.keys.filter((key) => !overlap.includes(key));
    for (const key of overlap) {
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
      } else {
        const successorInvolved = successor.keys.includes(key);
        if (successorInvolved) {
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
    }
    const filterMoving = (list, keptKeys) => (Array.isArray(list.moving) ? list.moving.filter((key) => keptKeys.includes(key)) : []);
    cancel = freezeRelationLabelList(
      cancelKeys,
      Object.fromEntries(cancelKeys.map((key) => [key, cancel.labels[key]])),
      filterMoving(cancel, cancelKeys),
    );
    complete = freezeRelationLabelList(
      completeKeys,
      Object.fromEntries(completeKeys.map((key) => [key, complete.labels[key]])),
      filterMoving(complete, completeKeys),
    );
    successor = freezeRelationLabelList(
      successorKeys,
      Object.fromEntries(successorKeys.map((key) => [key, successor.labels[key]])),
      filterMoving(successor, successorKeys),
    );
    merge = freezeRelationLabelList(
      mergeKeys,
      Object.fromEntries(mergeKeys.map((key) => [key, merge.labels[key]])),
      filterMoving(merge, mergeKeys),
    );
    agentWait = freezeRelationLabelList(
      agentWaitKeys,
      Object.fromEntries(agentWaitKeys.map((key) => [key, agentWait.labels[key]])),
      [],
    );
  }
  emitRelationSuccessorLabelWarnings(warnings, cacheKey, options.warn);
  return store(Object.freeze({
    cancel,
    complete,
    successor,
    merge,
    agentWait,
    closeAfter,
    warnings: Object.freeze(warnings.slice()),
  }));
}
