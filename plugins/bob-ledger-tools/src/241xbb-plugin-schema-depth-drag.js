// Depth-aware pointer drag for nested Schema Card outlines. A deliberate
// horizontal offset of at least one indent step chooses a new depth, using
// the outliner rule: at a gap, legal depths run from the depth of the row
// below up to one more than the depth of the row above, further bounded by
// the depth cap and by never dropping into the dragged subtree (the rows
// below exclude it, and apply-time choiceTree.transfer re-validates).
// Plain vertical drags stay on the legacy sibling path in 241ye.

function schemaDepthDragRange(options = {}) {
  const above = options.aboveDepth;
  const below = options.belowDepth;
  const height = Number.isInteger(options.subtreeHeight) && options.subtreeHeight >= 0
    ? options.subtreeHeight
    : 0;
  const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth >= 0
    ? options.maxDepth
    : 16;
  const min = Number.isInteger(below) && below >= 0 ? below : 0;
  const structMax = Number.isInteger(above) && above >= 0 ? above + 1 : 0;
  const max = Math.min(structMax, maxDepth - height);
  return { min, max, ok: max >= min };
}

function schemaDepthDragSteps(dx, indentPx) {
  const step = Number(indentPx);
  const delta = Number(dx);
  if (!Number.isFinite(step) || step <= 0 || !Number.isFinite(delta)) return null;
  return Math.trunc(delta / step);
}

function schemaDepthDragRows(tree, draggedKey) {
  try {
    const key = String(draggedKey ?? "");
    const preorder = typeof choiceTree?.preorder === "function" ? choiceTree.preorder(tree) : [];
    const hidden = new Set(
      typeof choiceTree?.subtreeKeys === "function" ? choiceTree.subtreeKeys(tree, key) : [key],
    );
    hidden.add(key);
    const rows = [];
    for (const rowKey of preorder) {
      if (hidden.has(rowKey)) continue;
      rows.push({ key: rowKey, depth: choiceTree.depthOf(tree, rowKey) });
    }
    return rows;
  } catch (_) {
    return [];
  }
}

// Pure drop-target math. Rows must be the projected pre-order minus the
// dragged subtree (see schemaDepthDragRows); the destination parent then
// can never sit inside the dragged subtree.
function schemaDepthDragPlan(options = {}) {
  const rows = Array.isArray(options.rows) ? options.rows : [];
  const draggedKey = String(options.draggedKey ?? "");
  const currentDepth = Number.isInteger(options.currentDepth) && options.currentDepth >= 0
    ? options.currentDepth
    : 0;
  const parentOf = options.parentOf && typeof options.parentOf === "object" ? options.parentOf : {};
  const height = Number.isInteger(options.subtreeHeight) && options.subtreeHeight >= 0
    ? options.subtreeHeight
    : 0;
  const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth >= 0
    ? options.maxDepth
    : 16;
  const gap = Number.isInteger(options.gap) ? options.gap : null;
  if (gap == null || gap < 0 || gap > rows.length || !draggedKey) {
    return { ok: false, reason: "no-gap", min: 0, max: 0, candidate: currentDepth };
  }
  const steps = schemaDepthDragSteps(options.dx, options.indentPx);
  if (steps == null) return { ok: false, reason: "no-indent", min: 0, max: 0, candidate: currentDepth };
  const above = gap > 0 ? rows[gap - 1] || null : null;
  const below = gap < rows.length ? rows[gap] || null : null;
  const range = schemaDepthDragRange({
    aboveDepth: above ? above.depth : null,
    belowDepth: below ? below.depth : null,
    subtreeHeight: height,
    maxDepth,
  });
  const candidate = currentDepth + steps;
  if (!range.ok) {
    const structMax = above ? above.depth + 1 : 0;
    const reason = maxDepth - height < range.min && structMax >= range.min ? "depth-cap" : "gap-fit";
    return { ok: false, reason, min: range.min, max: range.max, candidate };
  }
  if (candidate < range.min || candidate > range.max) {
    const reason = candidate > maxDepth - height ? "depth-cap" : "gap-fit";
    return { ok: false, reason, min: range.min, max: range.max, candidate };
  }
  let parent = null;
  if (candidate > 0) {
    for (let index = gap - 1; index >= 0; index -= 1) {
      if (rows[index].depth === candidate - 1) {
        parent = rows[index].key;
        break;
      }
    }
    if (parent == null) {
      return { ok: false, reason: "gap-fit", min: range.min, max: range.max, candidate };
    }
  }
  let index = 0;
  for (let cursor = 0; cursor < gap; cursor += 1) {
    const rowParent = parentOf[rows[cursor].key];
    const normalized = rowParent == null || rowParent === "" ? null : String(rowParent);
    if (String(normalized ?? "") === String(parent ?? "")) index += 1;
  }
  return { ok: true, depth: candidate, parent, index };
}

// One indent step in px: the median positive child-minus-parent left
// offset over painted rows. Null when nothing measurable paints (the card
// then keeps sibling-only drags).
function schemaDepthDragIndentPx(rects, parentOf, depthOf) {
  try {
    const get = rects instanceof Map
      ? (key) => rects.get(key)
      : (key) => rects?.[key];
    const diffs = [];
    for (const key of Object.keys(parentOf || {})) {
      const parent = parentOf[key];
      if (parent == null || parent === "") continue;
      if (typeof depthOf === "function") {
        try {
          if (Number(depthOf(key)) !== Number(depthOf(parent)) + 1) continue;
        } catch (_) { continue; }
      }
      const childRect = get(key);
      const parentRect = get(parent);
      if (!childRect || !parentRect) continue;
      const diff = Number(childRect.left) - Number(parentRect.left);
      if (Number.isFinite(diff) && diff > 0.5) diffs.push(diff);
    }
    if (!diffs.length) return null;
    diffs.sort((left, right) => left - right);
    return diffs[Math.floor(diffs.length / 2)];
  } catch (_) {
    return null;
  }
}

function schemaDragCollectFieldRects(root, arrangement, fieldKey) {
  const rects = new Map();
  try {
    const wanted = String(fieldKey || "");
    if (!wanted || !root || !arrangement || typeof arrangement.scopeIds !== "function") return rects;
    for (const scope of arrangement.scopeIds()) {
      const parsed = typeof schemaArrangeParseChoiceScope === "function"
        ? schemaArrangeParseChoiceScope(scope)
        : null;
      if (!parsed || parsed.field !== wanted) continue;
      const per = typeof schemaDragCollectRects === "function"
        ? schemaDragCollectRects(root, scope)
        : new Map();
      for (const [id, rect] of per) {
        if (!rects.has(id)) rects.set(id, rect);
      }
    }
  } catch (_) {}
  return rects;
}

// Depth session: the legacy sibling fields (scope, order, legal) drive
// plain vertical drags, while rows/parentOf drive deliberate sideways
// drops. moveTo stores the plan for the caret; drop recomputes it so a
// drop without a preceding move still resolves.
function createSchemaDepthDragSession(options = {}) {
  const scope = String(options.scope || "");
  const id = String(options.id ?? "");
  const fieldKey = String(options.fieldKey || "");
  const siblingOrder = Array.isArray(options.order) ? options.order.slice() : [];
  const siblingLegal = Array.isArray(options.legalGaps) ? options.legalGaps.slice() : [];
  const rows = Array.isArray(options.rows) ? options.rows.map((row) => ({ ...row })) : [];
  const parentOf = options.parentOf && typeof options.parentOf === "object" ? { ...options.parentOf } : {};
  const startX = Number.isFinite(Number(options.startX)) ? Number(options.startX) : null;
  const indentPx = Number.isFinite(Number(options.indentPx)) && Number(options.indentPx) > 0
    ? Number(options.indentPx)
    : null;
  const currentDepth = Number.isInteger(options.currentDepth) && options.currentDepth >= 0
    ? options.currentDepth
    : 0;
  const currentParent = options.currentParent == null || options.currentParent === ""
    ? null
    : String(options.currentParent);
  const subtreeHeight = Number.isInteger(options.subtreeHeight) && options.subtreeHeight >= 0
    ? options.subtreeHeight
    : 0;
  const maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth >= 0
    ? options.maxDepth
    : 16;
  const base = { rows, parentOf, draggedKey: id, currentDepth, subtreeHeight, maxDepth };
  function planFor(gap, dx) {
    return schemaDepthDragPlan({ ...base, gap, dx, indentPx });
  }
  return {
    kind: "depth",
    scope,
    id,
    fieldKey,
    order: siblingOrder,
    legal: siblingLegal,
    rows,
    startX,
    indentPx,
    currentDepth,
    currentParent,
    subtreeHeight,
    gap: null,
    dx: 0,
    plan: null,
    valid: false,
    moved: false,
    hoverScope: scope,
    moveTo(gap, hoverScope, x) {
      if (Number.isInteger(gap)) this.gap = gap;
      if (hoverScope !== undefined) this.hoverScope = hoverScope == null ? null : String(hoverScope);
      const pointerX = Number(x);
      this.dx = this.startX != null && Number.isFinite(pointerX) ? pointerX - this.startX : 0;
      this.moved = true;
      let sameField = false;
      try {
        const parsed = typeof schemaArrangeParseChoiceScope === "function"
          ? schemaArrangeParseChoiceScope(this.hoverScope)
          : null;
        sameField = Boolean(parsed) && parsed.field === this.fieldKey;
      } catch (_) {
        sameField = false;
      }
      const steps = schemaDepthDragSteps(this.dx, this.indentPx);
      if (steps == null || !sameField) {
        this.plan = null;
        this.valid = false;
        return false;
      }
      if (steps === 0) {
        this.plan = null;
        this.valid = this.hoverScope === this.scope
          && Number.isInteger(this.gap)
          && siblingLegal.includes(this.gap);
        return this.valid;
      }
      const plan = planFor(this.gap, this.dx);
      this.plan = plan.ok ? plan : null;
      this.valid = plan.ok === true;
      return this.valid;
    },
    drop() {
      if (!Number.isInteger(this.gap)) return { ok: false, code: "no-gap", gap: this.gap };
      const steps = schemaDepthDragSteps(this.dx, this.indentPx);
      if (steps == null) return { ok: false, code: "no-indent", gap: this.gap };
      if (steps === 0) {
        if (this.hoverScope !== this.scope) return { ok: false, code: "out-of-scope", gap: this.gap };
        if (!siblingLegal.includes(this.gap)) return { ok: false, code: "no-op", gap: this.gap };
        return { ok: true, kind: "sibling", gap: this.gap };
      }
      const plan = planFor(this.gap, this.dx);
      if (!plan.ok) {
        return {
          ok: false,
          code: plan.reason === "depth-cap" ? "depth-cap" : "gap-fit",
          gap: this.gap,
          plan,
        };
      }
      return {
        ok: true,
        kind: "depth",
        gap: this.gap,
        depth: plan.depth,
        parent: plan.parent,
        index: plan.index,
      };
    },
    cancel() {
      this.gap = null;
      this.dx = 0;
      this.plan = null;
      this.valid = false;
      this.moved = false;
    },
  };
}

function schemaDepthDragRefusalCopy(plan) {
  try {
    if (!plan || plan.ok !== false) return "Drag snapped back. Nothing was written.";
    if (plan.reason === "depth-cap") return "Already 16 levels deep.";
    const min = Number.isInteger(plan.min) ? plan.min : 0;
    const max = Number.isInteger(plan.max) ? plan.max : 0;
    const candidate = Number.isInteger(plan.candidate) ? plan.candidate : min;
    const fit = min === max ? `depth ${min} only` : `depths ${min}–${max}`;
    return `Depth ${candidate} does not fit here (${fit}). Drag snapped back.`;
  } catch (_) {
    return "Drag snapped back. Nothing was written.";
  }
}

function schemaDragDepthCaretLabel(parentLabel) {
  const parent = String(parentLabel || "").trim();
  return parent ? `↳ ${parent}` : "↰ top";
}

// The depth caret sits at the visual gap (before the row below, else after
// the row above), indents to the chosen depth, and names the destination
// parent. Invalid targets keep the position but wear is-not-allowed.
function schemaDragPaintDepthCaret(root, session, labelFor) {
  try {
    if (!root || !session || session.kind !== "depth" || !Number.isInteger(session.gap)) return null;
    const rows = Array.isArray(session.rows) ? session.rows : [];
    const below = session.gap < rows.length ? rows[session.gap] || null : null;
    const above = session.gap > 0 && rows.length
      ? rows[Math.min(session.gap, rows.length) - 1] || null
      : null;
    const anchorKey = below ? below.key : (above ? above.key : null);
    if (!anchorKey) return typeof schemaDragPaintCaret === "function"
      ? schemaDragPaintCaret(root, session)
      : null;
    const escaped = String(anchorKey).replace(/"/g, "");
    let anchor = null;
    try {
      anchor = root.querySelector?.(`[data-outline-key="${escaped}"]`) || null;
    } catch (_) {
      anchor = null;
    }
    try {
      const row = anchor?.parentNode || null;
      if (row && typeof row.getAttribute === "function"
        && String(row.getAttribute("class") || "").split(/\s+/).includes("bob-album-schema-choice-with-action")) {
        anchor = row;
      }
    } catch (_) {}
    if (!anchor) return typeof schemaDragPaintCaret === "function"
      ? schemaDragPaintCaret(root, session)
      : null;
    const caret = typeof schemaDragEnsureCaret === "function"
      ? schemaDragEnsureCaret(root, root?.ownerDocument) || schemaDragEnsureCaret(root, null)
      : null;
    if (!caret) return null;
    const plan = session.plan && session.valid ? session.plan : null;
    const depth = plan ? plan.depth : 0;
    try {
      const cls = `bob-album-schema-insert-caret has-depth${session.valid ? "" : " is-not-allowed"}`;
      if (typeof caret.setAttribute === "function") caret.setAttribute("class", cls);
      else caret.className = cls;
    } catch (_) {}
    try {
      if (caret.style && typeof caret.style === "object") {
        caret.style.marginLeft = plan && depth > 0
          ? `calc(${depth} * var(--bob-outline-step, 1.1em))`
          : "";
      }
    } catch (_) {}
    const label = plan
      ? schemaDragDepthCaretLabel(typeof labelFor === "function" ? labelFor(plan.parent) : "")
      : "";
    try {
      const doc = root?.ownerDocument || (typeof document !== "undefined" ? document : null);
      let text = null;
      for (const child of Array.from(caret.children || [])) {
        if (String(child.getAttribute?.("class") || "").split(/\s+/).includes("bob-album-schema-depth-caret-label")) {
          text = child;
          break;
        }
      }
      if (!label) {
        try {
          if (text) {
            if (typeof text.remove === "function") text.remove();
            else if (text.parentNode) text.parentNode.removeChild(text);
          }
        } catch (_) {}
      } else if (text) {
        if (typeof notebookSetText === "function") notebookSetText(text, label);
        else text.textContent = label;
      } else if (doc && typeof notebookCreateEl === "function") {
        const span = notebookCreateEl(doc, "span", "bob-album-schema-depth-caret-label");
        notebookSetText(span, label);
        span.setAttribute("aria-hidden", "true");
        caret.appendChild(span);
      } else if (doc && typeof doc.createElement === "function") {
        const span = doc.createElement("span");
        try { span.setAttribute("class", "bob-album-schema-depth-caret-label"); } catch (_) {}
        span.textContent = label;
        caret.appendChild(span);
      }
    } catch (_) {}
    try {
      const parent = anchor.parentNode || null;
      if (parent && typeof parent.insertBefore === "function") {
        parent.insertBefore(caret, below ? anchor : anchor.nextSibling || null);
      }
    } catch (_) {}
    return caret;
  } catch (_) {
    return null;
  }
}

// One caret entry point for both drag kinds: deliberate sideways offsets
// paint the depth caret at the visual gap, everything else keeps the
// legacy scope caret.
function schemaDragPaintSessionCaret(root, session, labelFor) {
  try {
    if (session && session.kind === "depth"
      && schemaDepthDragSteps(session.dx, session.indentPx) !== 0
      && Number.isInteger(session.gap)) {
      return schemaDragPaintDepthCaret(root, session, labelFor);
    }
  } catch (_) {}
  return typeof schemaDragPaintCaret === "function" ? schemaDragPaintCaret(root, session) : null;
}
