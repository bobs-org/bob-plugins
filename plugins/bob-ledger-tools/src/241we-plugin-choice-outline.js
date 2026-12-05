// Canonical choice outline for album subtracks: one iterative pre-order
// tree per Choices field. Matches bob-cli's ChoiceOutline (depth cap 16,
// fail-open to declared order). Plugins never write `parent:` themselves.
const ALBUM_CHOICE_OUTLINE_MAX_DEPTH = 16;

function albumChoiceOutlineParentOf(choice) {
  if (!choice || typeof choice !== "object") return { parent: null, invalid: false };
  const raw = Object.prototype.hasOwnProperty.call(choice, "parent") ? choice.parent : null;
  if (raw == null || raw === "") return { parent: null, invalid: false };
  if (typeof raw !== "string") return { parent: null, invalid: true, kind: typeof raw };
  const trimmed = raw.trim();
  if (!trimmed) return { parent: null, invalid: false };
  return { parent: trimmed, invalid: false };
}

function albumChoiceOutlineDeclared(choices) {
  const rows = Array.isArray(choices) ? choices : [];
  const nodes = [];
  const seen = new Set();
  for (const choice of rows) {
    const key = String(choice?.value ?? choice?.key ?? "");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const label = String(choice?.label ?? choice?.value ?? key);
    nodes.push({
      key,
      label,
      parent: null,
      ancestors: [],
      ancestorLabels: [],
      depth: 0,
      children: [],
      index: nodes.length,
    });
  }
  return nodes;
}

function albumChoiceOutlineNodeFrom(choice, extras = {}) {
  const key = String(choice?.value ?? choice?.key ?? extras.key ?? "");
  const label = String(choice?.label ?? choice?.value ?? extras.label ?? key);
  return {
    key,
    label,
    parent: extras.parent == null ? null : String(extras.parent),
    ancestors: Array.isArray(extras.ancestors) ? extras.ancestors.slice() : [],
    ancestorLabels: Array.isArray(extras.ancestorLabels) ? extras.ancestorLabels.slice() : [],
    depth: Number.isInteger(extras.depth) ? extras.depth : 0,
    children: Array.isArray(extras.children) ? extras.children.slice() : [],
    index: Number.isInteger(extras.index) ? extras.index : 0,
  };
}

function albumChoiceOutline(choices, options = {}) {
  const rows = Array.isArray(choices) ? choices : [];
  const isList = options.list === true;
  const declared = albumChoiceOutlineDeclared(rows);
  const byKey = new Map();
  for (const choice of rows) {
    const key = String(choice?.value ?? choice?.key ?? "");
    if (key) byKey.set(key, choice);
  }
  const problems = [];
  for (const choice of rows) {
    const key = String(choice?.value ?? choice?.key ?? "");
    if (!key) continue;
    const parsed = albumChoiceOutlineParentOf(choice);
    if (parsed.invalid) {
      problems.push({ kind: "non-string-parent", key, type: parsed.kind });
      continue;
    }
    if (!parsed.parent) continue;
    if (isList) {
      problems.push({ kind: "list-field", key });
      continue;
    }
    if (parsed.parent === key) problems.push({ kind: "self-parent", key });
    else if (!byKey.has(parsed.parent)) problems.push({ kind: "unknown-parent", key, parent: parsed.parent });
  }
  if (!isList) {
    const reportedCycles = new Set();
    for (const choice of rows) {
      const start = String(choice?.value ?? choice?.key ?? "");
      const parsed = albumChoiceOutlineParentOf(choice);
      if (!start || parsed.invalid || !parsed.parent) continue;
      const chain = [start];
      const seen = new Map([[start, 0]]);
      let cursor = start;
      while (chain.length <= rows.length + ALBUM_CHOICE_OUTLINE_MAX_DEPTH + 1) {
        const node = byKey.get(cursor);
        if (!node) break;
        const next = albumChoiceOutlineParentOf(node);
        if (next.invalid || !next.parent) break;
        if (next.parent === cursor) break;
        if (seen.has(next.parent)) {
          const first = seen.get(next.parent);
          const loopChain = chain.slice(first).concat([next.parent]);
          const canonical = loopChain.slice(0, -1).slice().sort().join("\0");
          if (!reportedCycles.has(canonical)) {
            reportedCycles.add(canonical);
            problems.push({ kind: "cycle", chain: loopChain });
          }
          break;
        }
        if (!byKey.has(next.parent)) break;
        seen.set(next.parent, chain.length);
        chain.push(next.parent);
        if (chain.length - 1 > ALBUM_CHOICE_OUTLINE_MAX_DEPTH) {
          problems.push({ kind: "too-deep", key: start, chain: chain.slice() });
          break;
        }
        cursor = next.parent;
      }
    }
  }
  const failOpen = {
    ok: false,
    hasNesting: false,
    depth: 0,
    problems,
    nodes: declared,
    node(key) { return declared.find((item) => item.key === String(key || "")) || null; },
    preorder() { return declared; },
    isDescendant() { return false; },
    subtree(key) {
      const node = this.node(key);
      return node ? [node] : [];
    },
  };
  if (problems.length || isList) return failOpen;

  const childrenOf = new Map();
  const roots = [];
  for (const choice of rows) {
    const key = String(choice?.value ?? choice?.key ?? "");
    if (!key) continue;
    const parsed = albumChoiceOutlineParentOf(choice);
    if (parsed.parent) {
      const list = childrenOf.get(parsed.parent) || [];
      list.push(key);
      childrenOf.set(parsed.parent, list);
    } else {
      roots.push(key);
    }
  }
  const nodes = [];
  const position = new Map();
  const visited = new Set();
  const stack = roots.slice().reverse().map((key) => ({ key, ancestors: [] }));
  while (stack.length) {
    const { key, ancestors } = stack.pop();
    if (visited.has(key)) continue;
    visited.add(key);
    const choice = byKey.get(key);
    const children = (childrenOf.get(key) || []).slice();
    const ancestorLabels = ancestors.map((ancestor) => {
      const parentChoice = byKey.get(ancestor);
      return String(parentChoice?.label ?? parentChoice?.value ?? ancestor);
    });
    const node = albumChoiceOutlineNodeFrom(choice, {
      key,
      parent: ancestors.length ? ancestors[ancestors.length - 1] : null,
      ancestors,
      ancestorLabels,
      depth: ancestors.length,
      children,
      index: nodes.length,
    });
    position.set(key, nodes.length);
    nodes.push(node);
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (visited.has(child)) continue;
      stack.push({ key: child, ancestors: ancestors.concat([key]) });
    }
  }
  const maxDepth = nodes.reduce((depth, node) => Math.max(depth, node.depth || 0), 0);
  return {
    ok: true,
    hasNesting: nodes.some((node) => Boolean(node.parent)),
    depth: maxDepth,
    problems: [],
    nodes,
    node(key) {
      const index = position.get(String(key || ""));
      return Number.isInteger(index) ? nodes[index] : null;
    },
    preorder() { return nodes; },
    isDescendant(descendant, ancestor) {
      const node = this.node(descendant);
      return Boolean(node && node.ancestors.includes(String(ancestor || "")));
    },
    subtree(key) {
      const root = this.node(key);
      if (!root) return [];
      const wanted = String(key);
      const out = [];
      for (const node of nodes.slice(root.index)) {
        if (node.key === wanted || node.ancestors.includes(wanted)) out.push(node);
        else if (node.depth <= root.depth && node.key !== wanted) break;
      }
      return out;
    },
  };
}

function albumChoiceOutlinePreorder(choices, options = {}) {
  return albumChoiceOutline(choices, options).preorder().map((node) => node.key);
}

function albumChoiceOutlineNode(choices, key, options = {}) {
  return albumChoiceOutline(choices, options).node(key);
}

function albumChoiceBreadcrumbLabels(choices, key, options = {}) {
  const node = albumChoiceOutline(choices, options).node(key);
  if (!node) return [];
  return node.ancestorLabels.concat([node.label]);
}

function albumChoiceBreadcrumbText(choices, key, options = {}) {
  return albumChoiceBreadcrumbLabels(choices, key, options).join(" › ");
}

function albumChoiceParentCandidates(choices, key, options = {}) {
  const outline = albumChoiceOutline(choices, options);
  const self = String(key || "");
  const rows = [];
  for (const node of outline.preorder()) {
    if (!self) {
      rows.push(node);
      continue;
    }
    if (node.key === self) continue;
    if (outline.isDescendant(node.key, self)) continue;
    rows.push(node);
  }
  const none = { value: "", label: "No parent", none: true, depth: 0, ancestorLabels: [] };
  const items = [{ ...none }].concat(rows.map((node) => ({
    value: node.key,
    label: node.label,
    none: false,
    depth: node.depth,
    parent: node.parent,
    ancestorLabels: node.ancestorLabels || [],
  })));
  const width = Math.max(1, String(items.length || 1).length);
  return items.map((item, index) => ({
    ...item,
    schemaIndex: index,
    code: String(index + 1).padStart(width, "0"),
  }));
}

function recordSheetChoiceDescription(field, value) {
  try {
    const choice = (Array.isArray(field && field.choices) ? field.choices : [])
      .find((item) => String(item && item.value) === String(value));
    if (!choice) return null;
    if (typeof albumDescriptionText === "function") return albumDescriptionText(choice.description);
    return typeof choice.description === "string" && choice.description.trim() ? choice.description.trim() : null;
  } catch (_) {
    return null;
  }
}

function albumChoiceChipModel(field, value) {
  const key = String(value == null ? "" : value);
  const choices = Array.isArray(field?.choices) ? field.choices : [];
  const choice = choices.find((item) => String(item?.value ?? "") === key);
  if (!choice) {
    return { text: key, label: key, ancestors: [], value: key, valid: false };
  }
  const label = String(choice.label || choice.value || key);
  const outline = albumChoiceOutline(choices, { list: field?.list === true });
  const node = outline.ok ? outline.node(key) : null;
  const ancestors = node && Array.isArray(node.ancestorLabels) ? node.ancestorLabels : [];
  const text = ancestors.length ? `${ancestors.join(" › ")} › ${label}` : label;
  return { text, label, ancestors, value: key, valid: true };
}

function albumChoiceTrackCrumb(fieldLabel, labels) {
  const crumbs = Array.isArray(labels) ? labels.slice(0, -1) : [];
  const head = String(fieldLabel || "");
  if (!crumbs.length) return head ? `${head} ›` : "›";
  return [head].concat(crumbs).filter(Boolean).join(" › ");
}

function albumChoiceTracksChoiceLabel(field, key, change) {
  const found = (Array.isArray(field?.choices) ? field.choices : [])
    .find((choice) => String(choice?.value ?? "") === String(key || ""));
  if (found && found.label) return String(found.label);
  const after = Array.isArray(change?.after) ? change.after : [];
  const before = Array.isArray(change?.before) ? change.before : [];
  return after[after.length - 1] || before[before.length - 1] || String(key || "");
}

function albumChoiceTracksPreviewText(report, model) {
  const tracks = Array.isArray(report?.tracks) ? report.tracks : [];
  if (!tracks.length) return "";
  const fields = Array.isArray(model?.fields) ? model.fields : [];
  const lines = [];
  for (const item of tracks) {
    const fieldKey = String(item?.field || "");
    const field = fields.find((row) => String(row?.key || "") === fieldKey) || { key: fieldKey, label: fieldKey };
    const fieldLabel = String(field.label || field.key || fieldKey);
    const choices = Array.isArray(item?.choices) ? item.choices : [];
    const moves = Array.isArray(item?.moves) ? item.moves : [];
    const rewrites = Array.isArray(item?.rewrites) ? item.rewrites : [];
    const moveBit = moves.length
      ? `${moves.length} page${moves.length === 1 ? "" : "s"} moves`
      : "";
    const rewriteBit = rewrites.length
      ? `${rewrites.length} page${rewrites.length === 1 ? "" : "s"} rewritten`
      : "";
    if (!choices.length) {
      const bits = [moveBit, rewriteBit].filter(Boolean);
      if (bits.length) lines.push(bits.join(" · "));
      continue;
    }
    for (const change of choices) {
      const label = albumChoiceTracksChoiceLabel(field, change?.key, change);
      const before = albumChoiceTrackCrumb(fieldLabel, change?.before);
      const after = albumChoiceTrackCrumb(fieldLabel, change?.after);
      const bits = [`${label}: ${before} → ${after}`, moveBit, rewriteBit].filter(Boolean);
      lines.push(bits.join(" · "));
    }
  }
  return lines.join(" ");
}
