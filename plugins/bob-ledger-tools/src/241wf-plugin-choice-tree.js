// DOM-free choice tree, bob-semantics replay, and declared-order compiler.
// Models one Choices field as a parent map plus ordered sibling groups.
// Gestures edit the projection; compile emits a self-verified envelope.
const CHOICE_TREE_MAX_DEPTH = 16;
const CHOICE_TREE_ROOT = "";

function choiceTreeKeyOf(choice) {
  return String(choice?.value ?? choice?.key ?? "");
}

function choiceTreeParseParent(choice) {
  if (!choice || typeof choice !== "object") return { parent: null, invalid: false };
  if (!Object.prototype.hasOwnProperty.call(choice, "parent")) return { parent: null, invalid: false };
  const raw = choice.parent;
  if (raw == null || raw === "") return { parent: null, invalid: false };
  if (typeof raw !== "string") return { parent: null, invalid: true, kind: typeof raw };
  const trimmed = raw.trim();
  if (!trimmed) return { parent: null, invalid: false };
  return { parent: trimmed, invalid: false };
}

function choiceTreeNormalizeEntries(choices) {
  const declared = [];
  const byKey = new Map();
  const rows = Array.isArray(choices) ? choices : [];
  for (const choice of rows) {
    const key = choiceTreeKeyOf(choice);
    if (!key || byKey.has(key)) continue;
    const parsed = choiceTreeParseParent(choice);
    const label = String(choice?.label ?? choice?.value ?? key);
    const emoji = typeof choice?.emoji === "string" ? choice.emoji : "";
    const description = Object.prototype.hasOwnProperty.call(choice || {}, "description")
      ? choice.description
      : undefined;
    const entry = {
      key,
      value: key,
      label,
      emoji,
      parent: parsed.invalid ? choice.parent : parsed.parent,
      description,
      invalidParent: parsed.invalid,
      invalidParentKind: parsed.invalid ? parsed.kind : null,
    };
    byKey.set(key, entry);
    declared.push(key);
  }
  return { declared, byKey };
}

function choiceTreeCollectProblems(declared, byKey, isList) {
  const problems = [];
  for (const key of declared) {
    const entry = byKey.get(key);
    if (entry.invalidParent) {
      problems.push({ kind: "non-string-parent", key, type: entry.invalidParentKind });
      continue;
    }
    if (!entry.parent) continue;
    if (isList) {
      problems.push({ kind: "list-field", key });
      continue;
    }
    if (entry.parent === key) problems.push({ kind: "self-parent", key });
    else if (!byKey.has(entry.parent)) problems.push({ kind: "unknown-parent", key, parent: entry.parent });
  }
  if (isList) return problems;
  const reportedCycles = new Set();
  for (const start of declared) {
    const entry = byKey.get(start);
    if (!entry || entry.invalidParent || !entry.parent) continue;
    const chain = [start];
    const seen = new Map([[start, 0]]);
    let cursor = start;
    while (chain.length <= declared.length + CHOICE_TREE_MAX_DEPTH + 1) {
      const node = byKey.get(cursor);
      if (!node || node.invalidParent || !node.parent) break;
      if (node.parent === cursor) break;
      if (seen.has(node.parent)) {
        const first = seen.get(node.parent);
        const loopChain = chain.slice(first).concat([node.parent]);
        const canonical = loopChain.slice(0, -1).slice().sort().join("\0");
        if (!reportedCycles.has(canonical)) {
          reportedCycles.add(canonical);
          problems.push({ kind: "cycle", chain: loopChain });
        }
        break;
      }
      if (!byKey.has(node.parent)) break;
      seen.set(node.parent, chain.length);
      chain.push(node.parent);
      if (chain.length - 1 > CHOICE_TREE_MAX_DEPTH) {
        problems.push({ kind: "too-deep", key: start, chain: chain.slice() });
        break;
      }
      cursor = node.parent;
    }
  }
  return problems;
}

function choiceTreeChildrenMap(declared, parentOf) {
  const childrenOf = { [CHOICE_TREE_ROOT]: [] };
  for (const key of declared) childrenOf[key] = [];
  for (const key of declared) {
    const parent = parentOf[key];
    const id = parent == null || parent === "" ? CHOICE_TREE_ROOT : parent;
    if (!childrenOf[id]) childrenOf[id] = [];
    childrenOf[id].push(key);
  }
  return childrenOf;
}

function choiceTreeWalkPreorder(childrenOf) {
  const out = [];
  const visited = new Set();
  const stack = (childrenOf[CHOICE_TREE_ROOT] || []).slice().reverse();
  while (stack.length) {
    const key = stack.pop();
    if (visited.has(key)) continue;
    visited.add(key);
    out.push(key);
    const children = childrenOf[key] || [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      if (!visited.has(children[index])) stack.push(children[index]);
    }
  }
  return out;
}

function choiceTreeCopyMap(source) {
  const copy = {};
  for (const [key, value] of Object.entries(source || {})) copy[key] = value;
  return copy;
}

function choiceTreeCopyLists(source) {
  const copy = {};
  for (const [key, value] of Object.entries(source || {})) {
    copy[key] = Array.isArray(value) ? value.slice() : value;
  }
  return copy;
}

function choiceTreeFreeze(tree) {
  return tree;
}

function choiceTreeFromState({
  declared,
  parentOf,
  labels,
  emoji,
  descriptions,
  list = false,
  problems = [],
  held = false,
}) {
  const childrenOf = choiceTreeChildrenMap(declared, parentOf);
  const preorderKeys = held ? declared.slice() : choiceTreeWalkPreorder(childrenOf);
  const tree = {
    held: Boolean(held),
    list: Boolean(list),
    problems: problems.slice(),
    declared: declared.slice(),
    parentOf: choiceTreeCopyMap(parentOf),
    childrenOf: choiceTreeCopyLists(childrenOf),
    labels: choiceTreeCopyMap(labels),
    emoji: choiceTreeCopyMap(emoji),
    descriptions: choiceTreeCopyMap(descriptions),
    preorderKeys,
  };
  return choiceTreeFreeze(tree);
}

function choiceTreeFromChoices(choices, options = {}) {
  const isList = options.list === true;
  const { declared, byKey } = choiceTreeNormalizeEntries(choices);
  const problems = choiceTreeCollectProblems(declared, byKey, isList);
  const labels = {};
  const emoji = {};
  const descriptions = {};
  const parentOf = {};
  for (const key of declared) {
    const entry = byKey.get(key);
    labels[key] = entry.label;
    emoji[key] = entry.emoji;
    if (entry.description !== undefined) descriptions[key] = entry.description;
    parentOf[key] = entry.invalidParent ? null : entry.parent;
  }
  const held = problems.length > 0;
  if (held) {
    for (const key of declared) parentOf[key] = null;
  }
  return choiceTreeFromState({
    declared,
    parentOf,
    labels,
    emoji,
    descriptions,
    list: isList,
    problems,
    held,
  });
}

function choiceTreeAsTree(input, options = {}) {
  if (input && Array.isArray(input.declared) && input.parentOf && typeof input.parentOf === "object") {
    return input;
  }
  return choiceTreeFromChoices(input, options);
}

function choiceTreeLabel(tree, key) {
  return tree.labels[key] || String(key || "");
}

function choiceTreePreorder(tree) {
  if (!tree) return [];
  if (tree.held) return (tree.declared || []).slice();
  if (Array.isArray(tree.preorderKeys) && tree.preorderKeys.length === (tree.declared || []).length) {
    return tree.preorderKeys.slice();
  }
  return choiceTreeWalkPreorder(tree.childrenOf || {});
}

function choiceTreeParentId(tree, key) {
  const parent = tree.parentOf[key];
  return parent == null || parent === "" ? null : parent;
}

function choiceTreeSiblingsOf(tree, key) {
  if (!tree || !key) return [];
  if (tree.held) return (tree.declared || []).slice();
  const parent = choiceTreeParentId(tree, key);
  const id = parent == null ? CHOICE_TREE_ROOT : parent;
  return (tree.childrenOf[id] || []).slice();
}

function choiceTreeSlotOf(tree, key) {
  return choiceTreeSiblingsOf(tree, key).indexOf(key);
}

function choiceTreeDepthOf(tree, key) {
  if (!tree || tree.held || !Object.prototype.hasOwnProperty.call(tree.parentOf, key)) return 0;
  let depth = 0;
  let cursor = key;
  const seen = new Set([cursor]);
  while (true) {
    const parent = choiceTreeParentId(tree, cursor);
    if (parent == null) break;
    if (seen.has(parent)) break;
    seen.add(parent);
    depth += 1;
    cursor = parent;
  }
  return depth;
}

function choiceTreeSubtreeHeight(tree, key) {
  if (!tree || tree.held) return 0;
  let maxHeight = 0;
  const stack = (tree.childrenOf[key] || []).map((child) => [child, 1]);
  const seen = new Set([key]);
  while (stack.length) {
    const [cursor, height] = stack.pop();
    if (seen.has(cursor)) continue;
    seen.add(cursor);
    maxHeight = Math.max(maxHeight, height);
    for (const child of tree.childrenOf[cursor] || []) stack.push([child, height + 1]);
  }
  return maxHeight;
}

function choiceTreeSubtreeKeys(tree, key) {
  if (!tree || !Object.prototype.hasOwnProperty.call(tree.parentOf, key)) return [];
  if (tree.held) return [key];
  const out = [];
  const stack = [key];
  const seen = new Set();
  while (stack.length) {
    const cursor = stack.pop();
    if (seen.has(cursor)) continue;
    seen.add(cursor);
    out.push(cursor);
    const children = tree.childrenOf[cursor] || [];
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
  }
  return out;
}

function choiceTreeAncestorDepthMap(parentOf, key) {
  let depth = 0;
  let cursor = key;
  const seen = new Set([cursor]);
  while (true) {
    const parent = parentOf[cursor];
    if (parent == null || parent === "") break;
    if (seen.has(parent)) break;
    seen.add(parent);
    depth += 1;
    cursor = parent;
  }
  return depth;
}

function choiceTreeSubtreeHeightMap(declared, parentOf, key) {
  const childrenOf = choiceTreeChildrenMap(declared, parentOf);
  let maxHeight = 0;
  const stack = (childrenOf[key] || []).map((child) => [child, 1]);
  const seen = new Set([key]);
  while (stack.length) {
    const [cursor, height] = stack.pop();
    if (seen.has(cursor)) continue;
    seen.add(cursor);
    maxHeight = Math.max(maxHeight, height);
    for (const child of childrenOf[cursor] || []) stack.push([child, height + 1]);
  }
  return maxHeight;
}

function choiceTreeValidateParent(declared, parentOf, value, parent, isNew) {
  if (parent == null || parent === "") return { ok: true };
  if (parent === value) {
    return { ok: false, code: "choice_parent_invalid" };
  }
  if (!declared.includes(parent)) {
    return { ok: false, code: "choice_parent_invalid" };
  }
  let cursor = parent;
  const seen = new Set([value, parent]);
  while (true) {
    const next = parentOf[cursor];
    if (next == null || next === "") break;
    if (next === value) return { ok: false, code: "choice_parent_invalid" };
    if (seen.has(next)) break;
    seen.add(next);
    cursor = next;
  }
  const parentDepth = choiceTreeAncestorDepthMap(parentOf, parent);
  const height = isNew ? 0 : choiceTreeSubtreeHeightMap(declared, parentOf, value);
  if (parentDepth + 1 + height > CHOICE_TREE_MAX_DEPTH) {
    return { ok: false, code: "choice_parent_invalid" };
  }
  return { ok: true };
}

function choiceTreeRefused(reason, copy) {
  return { refused: true, reason, copy };
}

function choiceTreeHeldRefuse(tree) {
  if (tree?.held) {
    const listProblem = (tree.problems || []).some((problem) => problem.kind === "list-field");
    if (listProblem) {
      return choiceTreeRefused("list-field", "Subtracks need a single-value field");
    }
    return choiceTreeRefused("held-outline", "Outline held");
  }
  return null;
}

function choiceTreeEntries(tree) {
  return (tree.declared || []).map((key) => {
    const parent = choiceTreeParentId(tree, key);
    const row = {
      value: key,
      key,
      label: choiceTreeLabel(tree, key),
      emoji: tree.emoji[key] || "",
      parent,
    };
    if (Object.prototype.hasOwnProperty.call(tree.descriptions, key)) {
      row.description = tree.descriptions[key];
    }
    return row;
  });
}

function choiceTreeSameKeys(left, right) {
  if (left.length !== right.length) return false;
  return left.every((key, index) => key === right[index]);
}

function choiceTreeSameProjection(left, right) {
  const leftKeys = choiceTreePreorder(left);
  const rightKeys = choiceTreePreorder(right);
  if (!choiceTreeSameKeys(leftKeys, rightKeys)) return false;
  for (const key of leftKeys) {
    if (choiceTreeParentId(left, key) !== choiceTreeParentId(right, key)) return false;
  }
  const leftRoot = (left.childrenOf[CHOICE_TREE_ROOT] || []).slice();
  const rightRoot = (right.childrenOf[CHOICE_TREE_ROOT] || []).slice();
  if (!choiceTreeSameKeys(leftRoot, rightRoot)) return false;
  for (const key of leftKeys) {
    const leftKids = (left.childrenOf[key] || []).slice();
    const rightKids = (right.childrenOf[key] || []).slice();
    if (!choiceTreeSameKeys(leftKids, rightKids)) return false;
  }
  return true;
}

function choiceTreeReplay(entries, ops) {
  const start = choiceTreeAsTree(entries);
  let declared = start.declared.slice();
  const parentOf = choiceTreeCopyMap(start.parentOf);
  const labels = choiceTreeCopyMap(start.labels);
  const emoji = choiceTreeCopyMap(start.emoji);
  const descriptions = choiceTreeCopyMap(start.descriptions);
  const list = start.list === true;

  function childrenOf(key) {
    return declared.filter((candidate) => {
      const parent = parentOf[candidate];
      if (key == null || key === "") return parent == null || parent === "";
      return parent === key;
    });
  }

  for (const op of Array.isArray(ops) ? ops : []) {
    if (!op || typeof op !== "object") return { ok: false, code: "compile-mismatch" };
    if (op.op === "choice.set") {
      const value = String(op.value ?? "");
      if (!declared.includes(value)) return { ok: false, code: "missing_target" };
      const set = op.set && typeof op.set === "object" ? op.set : {};
      if (Object.prototype.hasOwnProperty.call(set, "parent")) {
        if (list && set.parent != null && set.parent !== "") {
          return { ok: false, code: "choice_parent_invalid" };
        }
        let nextParent = set.parent;
        if (nextParent === "") return { ok: false, code: "choice_parent_invalid" };
        if (nextParent == null) nextParent = null;
        else if (typeof nextParent !== "string") return { ok: false, code: "choice_parent_invalid" };
        const check = choiceTreeValidateParent(declared, parentOf, value, nextParent, false);
        if (!check.ok) return check;
        parentOf[value] = nextParent;
      }
      if (typeof set.label === "string") labels[value] = set.label;
      if (typeof set.emoji === "string") emoji[value] = set.emoji;
      if (Object.prototype.hasOwnProperty.call(set, "description")) descriptions[value] = set.description;
    } else if (op.op === "choice.move") {
      const value = String(op.value ?? "");
      const from = declared.indexOf(value);
      if (from < 0) return { ok: false, code: "missing_target" };
      const position = op.position;
      if (!Number.isInteger(position) || position < 0 || position >= declared.length) {
        return { ok: false, code: "position_out_of_range" };
      }
      if (position !== from) {
        declared.splice(from, 1);
        declared.splice(position, 0, value);
      }
    } else if (op.op === "choice.add") {
      const value = String(op.restore_value ?? op.value ?? op.key ?? "");
      if (!value) return { ok: false, code: "missing_target" };
      if (declared.includes(value)) return { ok: false, code: "derived_key_collision" };
      const insertAt = op.position == null ? declared.length : op.position;
      if (!Number.isInteger(insertAt) || insertAt < 0 || insertAt > declared.length) {
        return { ok: false, code: "position_out_of_range" };
      }
      let parent = Object.prototype.hasOwnProperty.call(op, "parent") ? op.parent : null;
      if (parent === "") parent = null;
      if (parent != null && typeof parent !== "string") return { ok: false, code: "choice_parent_invalid" };
      if (list && parent != null) return { ok: false, code: "choice_parent_invalid" };
      const check = choiceTreeValidateParent(declared, parentOf, value, parent, true);
      if (!check.ok) return check;
      declared.splice(insertAt, 0, value);
      parentOf[value] = parent;
      labels[value] = String(op.label ?? value);
      emoji[value] = typeof op.emoji === "string" ? op.emoji : "";
      if (Object.prototype.hasOwnProperty.call(op, "description")) descriptions[value] = op.description;
    } else if (op.op === "choice.remove") {
      const value = String(op.value ?? "");
      if (!declared.includes(value)) return { ok: false, code: "missing_target" };
      const kids = childrenOf(value);
      if (kids.length) return { ok: false, code: "choice_has_children" };
      declared = declared.filter((key) => key !== value);
      delete parentOf[value];
      delete labels[value];
      delete emoji[value];
      delete descriptions[value];
    } else {
      return { ok: false, code: "compile-mismatch" };
    }
  }

  const tree = choiceTreeFromState({
    declared,
    parentOf,
    labels,
    emoji,
    descriptions,
    list,
    problems: [],
    held: false,
  });
  return { ok: true, tree, entries: choiceTreeEntries(tree) };
}

function choiceTreeIsFlat(tree) {
  if (!tree || tree.held) return false;
  return choiceTreePreorder(tree).every((key) => choiceTreeParentId(tree, key) == null);
}

function choiceTreeCompile(savedChoices, target, options = {}) {
  const saved = choiceTreeAsTree(savedChoices, options);
  const targetTree = choiceTreeAsTree(target, options);
  if (saved.held || targetTree.held) return { ok: false, code: "held-outline" };
  const add = options.add && typeof options.add === "object" ? options.add : null;
  const targetDeclared = choiceTreePreorder(targetTree);
  const savedSet = new Set(saved.declared);
  const extra = targetDeclared.filter((key) => !savedSet.has(key));
  const missing = saved.declared.filter((key) => !targetDeclared.includes(key));
  if (extra.length > 1 || missing.length) return { ok: false, code: "compile-mismatch" };
  const addKey = extra[0] || "";
  const requestedAdd = add ? String(add.key ?? add.value ?? "") : "";
  if (requestedAdd && addKey && requestedAdd !== addKey) return { ok: false, code: "compile-mismatch" };

  const ops = [];
  let parentChanges = 0;
  for (const key of targetDeclared) {
    if (key === addKey) continue;
    const fromParent = choiceTreeParentId(saved, key);
    const toParent = choiceTreeParentId(targetTree, key);
    if (fromParent !== toParent) {
      ops.push({ op: "choice.set", value: key, set: { parent: toParent } });
      parentChanges += 1;
    }
  }

  const existingTarget = targetDeclared.filter((key) => key !== addKey);
  if (typeof schemaArrangeAbsoluteOrderOps !== "function") {
    return { ok: false, code: "compile-mismatch" };
  }
  const moveOps = schemaArrangeAbsoluteOrderOps(saved.declared, existingTarget, (id, position) => ({
    op: "choice.move",
    value: id,
    position,
  }));
  if (!moveOps) return { ok: false, code: "compile-mismatch" };
  ops.push(...moveOps);

  if (addKey) {
    const position = targetDeclared.indexOf(addKey);
    const parent = choiceTreeParentId(targetTree, addKey);
    const addOp = {
      op: "choice.add",
      label: add.label || choiceTreeLabel(targetTree, addKey),
      parent,
      position,
      restore_value: addKey,
      description: Object.prototype.hasOwnProperty.call(add, "description")
        ? add.description
        : (Object.prototype.hasOwnProperty.call(targetTree.descriptions, addKey)
          ? targetTree.descriptions[addKey]
          : null),
    };
    const addEmoji = add.emoji || targetTree.emoji[addKey] || "";
    if (addEmoji) addOp.emoji = addEmoji;
    ops.push(addOp);
  }

  const replayed = choiceTreeReplay(choiceTreeEntries(saved), ops);
  if (!replayed.ok) return { ok: false, code: replayed.code };
  if (!choiceTreeSameProjection(replayed.tree, targetTree)) {
    return { ok: false, code: "compile-mismatch" };
  }
  if (!choiceTreeSameKeys(replayed.tree.declared, choiceTreePreorder(replayed.tree))) {
    return { ok: false, code: "compile-mismatch" };
  }
  const tidied = !choiceTreeSameKeys(saved.declared, choiceTreePreorder(saved));
  return {
    ok: true,
    ops,
    tidied,
    parentChanges,
    moveCount: moveOps.length,
  };
}

function choiceTreeMissing(tree, key) {
  if (!key || !Object.prototype.hasOwnProperty.call(tree.parentOf, key)) {
    return choiceTreeRefused("missing-target", "Choice is gone");
  }
  return null;
}

function choiceTreeWouldExceedDepth(tree, key, parent) {
  if (parent == null || parent === "") return false;
  const parentDepth = choiceTreeDepthOf(tree, parent);
  const height = choiceTreeSubtreeHeight(tree, key);
  return parentDepth + 1 + height > CHOICE_TREE_MAX_DEPTH;
}

function choiceTreeIsDescendant(tree, candidate, ancestor) {
  let cursor = candidate;
  const seen = new Set();
  while (cursor) {
    if (seen.has(cursor)) return false;
    seen.add(cursor);
    const parent = choiceTreeParentId(tree, cursor);
    if (parent == null) return false;
    if (parent === ancestor) return true;
    cursor = parent;
  }
  return false;
}

function choiceTreeTransfer(tree, key, parent, index) {
  const held = choiceTreeHeldRefuse(tree);
  if (held) return held;
  const missing = choiceTreeMissing(tree, key);
  if (missing) return missing;
  let destParent = parent == null || parent === "" ? null : String(parent);
  if (destParent === key || choiceTreeIsDescendant(tree, destParent, key)) {
    return choiceTreeRefused("choice_parent_invalid", `${choiceTreeLabel(tree, key)} cannot nest under itself`);
  }
  if (destParent && !Object.prototype.hasOwnProperty.call(tree.parentOf, destParent)) {
    return choiceTreeRefused("choice_parent_invalid", "Unknown parent");
  }
  if (choiceTreeWouldExceedDepth(tree, key, destParent)) {
    return choiceTreeRefused("depth-cap", "Already 16 levels deep");
  }
  const parentOf = choiceTreeCopyMap(tree.parentOf);
  const fromParent = choiceTreeParentId(tree, key);
  const fromId = fromParent == null ? CHOICE_TREE_ROOT : fromParent;
  const destId = destParent == null ? CHOICE_TREE_ROOT : destParent;
  const fromSiblings = (tree.childrenOf[fromId] || []).slice();
  let destSiblings = destId === fromId ? fromSiblings : (tree.childrenOf[destId] || []).slice();
  const currentIndex = destSiblings.indexOf(key);
  const destCount = currentIndex >= 0 ? destSiblings.length : destSiblings.length + 1;
  if (!Number.isInteger(index)) {
    return choiceTreeRefused("position_out_of_range", "That slot is not available");
  }
  const clamped = Math.max(0, Math.min(destCount - 1, index));
  if (destId === fromId && currentIndex === clamped) return tree;
  parentOf[key] = destParent;
  const nextChildren = choiceTreeCopyLists(tree.childrenOf);
  nextChildren[fromId] = fromSiblings.filter((item) => item !== key);
  const destList = destId === fromId
    ? nextChildren[fromId]
    : (nextChildren[destId] || []).filter((item) => item !== key);
  const insertAt = Math.max(0, Math.min(destList.length, clamped));
  destList.splice(insertAt, 0, key);
  nextChildren[destId] = destList;
  const nextDeclared = choiceTreeWalkPreorder(nextChildren);
  return choiceTreeFromState({
    declared: nextDeclared,
    parentOf,
    labels: tree.labels,
    emoji: tree.emoji,
    descriptions: tree.descriptions,
    list: tree.list,
    problems: [],
    held: false,
  });
}

function choiceTreeReorderSibling(tree, key, toIndex) {
  const held = choiceTreeHeldRefuse(tree);
  if (held) return held;
  const missing = choiceTreeMissing(tree, key);
  if (missing) return missing;
  const siblings = choiceTreeSiblingsOf(tree, key);
  if (!siblings.length) return tree;
  const numeric = Number(toIndex);
  const clamped = Number.isFinite(numeric)
    ? Math.max(0, Math.min(siblings.length - 1, Math.trunc(numeric)))
    : choiceTreeSlotOf(tree, key);
  return choiceTreeTransfer(tree, key, choiceTreeParentId(tree, key), clamped);
}

function choiceTreeReparentLast(tree, key, parent) {
  const held = choiceTreeHeldRefuse(tree);
  if (held) return held;
  const missing = choiceTreeMissing(tree, key);
  if (missing) return missing;
  const destParent = parent == null || parent === "" ? null : String(parent);
  const destId = destParent == null ? CHOICE_TREE_ROOT : destParent;
  const dest = (tree.childrenOf[destId] || []).slice();
  const already = dest.includes(key);
  const lastIndex = already ? dest.length - 1 : dest.length;
  return choiceTreeTransfer(tree, key, destParent, lastIndex);
}

function choiceTreePlanAdd(tree, spec = {}) {
  const held = choiceTreeHeldRefuse(tree);
  if (held) return held;
  if (spec.root === true) {
    const roots = tree.childrenOf[CHOICE_TREE_ROOT] || [];
    return { parent: null, siblingIndex: roots.length };
  }
  if (spec.childOf != null && spec.childOf !== "") {
    const parent = String(spec.childOf);
    const missing = choiceTreeMissing(tree, parent);
    if (missing) return missing;
    if (choiceTreeDepthOf(tree, parent) + 1 > CHOICE_TREE_MAX_DEPTH) {
      return choiceTreeRefused("depth-cap", "Already 16 levels deep");
    }
    const kids = tree.childrenOf[parent] || [];
    return { parent, siblingIndex: kids.length };
  }
  if (spec.after != null && spec.after !== "") {
    const after = String(spec.after);
    const missing = choiceTreeMissing(tree, after);
    if (missing) return missing;
    const parent = choiceTreeParentId(tree, after);
    return { parent, siblingIndex: choiceTreeSlotOf(tree, after) + 1 };
  }
  return choiceTreeRefused("missing-target", "No add destination");
}

function choiceTreePlaceAdd(tree, plan, entry = {}) {
  if (plan?.refused) return plan;
  const held = choiceTreeHeldRefuse(tree);
  if (held) return held;
  const key = String(entry.key ?? entry.value ?? "");
  if (!key) return choiceTreeRefused("missing-target", "New choice needs a key");
  if (Object.prototype.hasOwnProperty.call(tree.parentOf, key)) {
    return choiceTreeRefused("derived_key_collision", "That choice already exists");
  }
  const parent = plan.parent == null || plan.parent === "" ? null : String(plan.parent);
  if (parent && !Object.prototype.hasOwnProperty.call(tree.parentOf, parent)) {
    return choiceTreeRefused("choice_parent_invalid", "Unknown parent");
  }
  if (parent && choiceTreeDepthOf(tree, parent) + 1 > CHOICE_TREE_MAX_DEPTH) {
    return choiceTreeRefused("depth-cap", "Already 16 levels deep");
  }
  const parentOf = choiceTreeCopyMap(tree.parentOf);
  parentOf[key] = parent;
  const labels = choiceTreeCopyMap(tree.labels);
  const emoji = choiceTreeCopyMap(tree.emoji);
  const descriptions = choiceTreeCopyMap(tree.descriptions);
  labels[key] = String(entry.label ?? key);
  emoji[key] = typeof entry.emoji === "string" ? entry.emoji : "";
  if (Object.prototype.hasOwnProperty.call(entry, "description")) descriptions[key] = entry.description;
  const destId = parent == null ? CHOICE_TREE_ROOT : parent;
  const dest = (tree.childrenOf[destId] || []).slice();
  const insertAt = Math.max(0, Math.min(dest.length, Number.isInteger(plan.siblingIndex) ? plan.siblingIndex : dest.length));
  dest.splice(insertAt, 0, key);
  const nextChildren = choiceTreeCopyLists(tree.childrenOf);
  nextChildren[destId] = dest;
  const declared = choiceTreeWalkPreorder(nextChildren);
  return choiceTreeFromState({
    declared,
    parentOf,
    labels,
    emoji,
    descriptions,
    list: tree.list,
    problems: [],
    held: false,
  });
}

function choiceTreeNest(tree, key) {
  const held = choiceTreeHeldRefuse(tree);
  if (held) return held;
  const missing = choiceTreeMissing(tree, key);
  if (missing) return missing;
  const siblings = choiceTreeSiblingsOf(tree, key);
  const slot = siblings.indexOf(key);
  if (slot <= 0) {
    return choiceTreeRefused("no-previous-sibling", `Nothing above ${choiceTreeLabel(tree, key)} to nest under`);
  }
  const previous = siblings[slot - 1];
  if (choiceTreeWouldExceedDepth(tree, key, previous)) {
    return choiceTreeRefused("depth-cap", "Already 16 levels deep");
  }
  return choiceTreeReparentLast(tree, key, previous);
}

function choiceTreeLift(tree, key) {
  const held = choiceTreeHeldRefuse(tree);
  if (held) return held;
  const missing = choiceTreeMissing(tree, key);
  if (missing) return missing;
  const parent = choiceTreeParentId(tree, key);
  if (parent == null) {
    return choiceTreeRefused("already-top-level", `${choiceTreeLabel(tree, key)} is already top level`);
  }
  const grandparent = choiceTreeParentId(tree, parent);
  const destId = grandparent == null ? CHOICE_TREE_ROOT : grandparent;
  const dest = (tree.childrenOf[destId] || []).slice();
  const parentSlot = dest.indexOf(parent);
  return choiceTreeTransfer(tree, key, grandparent, parentSlot + 1);
}

function choiceTreeLiftChildren(tree, key) {
  const held = choiceTreeHeldRefuse(tree);
  if (held) return held;
  const missing = choiceTreeMissing(tree, key);
  if (missing) return missing;
  const kids = (tree.childrenOf[key] || []).slice();
  if (!kids.length) return tree;
  const parent = choiceTreeParentId(tree, key);
  const destId = parent == null ? CHOICE_TREE_ROOT : parent;
  const siblings = (tree.childrenOf[destId] || []).slice();
  const slot = siblings.indexOf(key);
  const parentOf = choiceTreeCopyMap(tree.parentOf);
  for (const child of kids) parentOf[child] = parent;
  const nextSiblings = siblings.slice(0, slot).concat(kids, [key], siblings.slice(slot + 1));
  const nextChildren = choiceTreeCopyLists(tree.childrenOf);
  nextChildren[destId] = nextSiblings;
  nextChildren[key] = [];
  const declared = choiceTreeWalkPreorder(nextChildren);
  return choiceTreeFromState({
    declared,
    parentOf,
    labels: tree.labels,
    emoji: tree.emoji,
    descriptions: tree.descriptions,
    list: tree.list,
    problems: [],
    held: false,
  });
}

function choiceTreeParentCandidates(tree, key) {
  const rows = [{
    value: "",
    label: "No parent · top level",
    emoji: "",
    depth: 0,
    crumbs: [],
    none: true,
  }];
  const self = key == null || key === "" ? "" : String(key);
  const present = self && Object.prototype.hasOwnProperty.call(tree.parentOf, self);
  const height = present ? choiceTreeSubtreeHeight(tree, self) : 0;
  let excludedSubtree = 0;
  let hiddenForDepth = 0;
  for (const nodeKey of choiceTreePreorder(tree)) {
    if (present && (nodeKey === self || choiceTreeIsDescendant(tree, nodeKey, self))) {
      excludedSubtree += 1;
      continue;
    }
    const destDepth = choiceTreeDepthOf(tree, nodeKey);
    if (destDepth + 1 + height > CHOICE_TREE_MAX_DEPTH) {
      hiddenForDepth += 1;
      continue;
    }
    const crumbs = [];
    let cursor = choiceTreeParentId(tree, nodeKey);
    const chain = [];
    while (cursor) {
      chain.push(choiceTreeLabel(tree, cursor));
      cursor = choiceTreeParentId(tree, cursor);
    }
    rows.push({
      value: nodeKey,
      label: choiceTreeLabel(tree, nodeKey),
      emoji: tree.emoji[nodeKey] || "",
      depth: destDepth,
      crumbs: chain.reverse(),
      none: false,
    });
  }
  const width = Math.max(1, String(rows.length || 1).length);
  const coded = rows.map((row, index) => ({
    ...row,
    code: String(index + 1).padStart(width, "0"),
  }));
  coded.excludedSubtree = excludedSubtree;
  coded.hiddenForDepth = hiddenForDepth;
  return coded;
}

const choiceTree = {
  MAX_DEPTH: CHOICE_TREE_MAX_DEPTH,
  fromChoices: choiceTreeFromChoices,
  replay: choiceTreeReplay,
  compile: choiceTreeCompile,
  reorderSibling: choiceTreeReorderSibling,
  reparentLast: choiceTreeReparentLast,
  planAdd: choiceTreePlanAdd,
  placeAdd: choiceTreePlaceAdd,
  nest: choiceTreeNest,
  lift: choiceTreeLift,
  liftChildren: choiceTreeLiftChildren,
  transfer: choiceTreeTransfer,
  parentCandidates: choiceTreeParentCandidates,
  preorder: choiceTreePreorder,
  depthOf: choiceTreeDepthOf,
  subtreeHeight: choiceTreeSubtreeHeight,
  siblingsOf: choiceTreeSiblingsOf,
  slotOf: choiceTreeSlotOf,
  entries: choiceTreeEntries,
  subtreeKeys: choiceTreeSubtreeKeys,
  isFlat: choiceTreeIsFlat,
};
