// Shared album/bank arrangement DOM helpers: scopes, loudness, pending
// bar text, delta badges, FLIP runner, gap badges, and live announcer.
// DOM-free math (arrangeGapHintLabels, arrangeFlipPlan) stays in the
// pure model fragment; this file only reads the DOM and formats text.
function schemaArrangeScopesFromAlbumModel(model) {
  const scopes = {};
  const fields = Array.isArray(model?.fields) ? model.fields : [];
  scopes.fields = fields.map((field) => String(field?.key || "")).filter(Boolean);
  for (const field of fields) {
    const key = String(field?.key || "");
    if (!key) continue;
    if (String(field?.kind || "") !== "choices") continue;
    const choices = Array.isArray(field?.choices) ? field.choices : [];
    const tree = model?.subtracksCapable === true && field?.list !== true
      && typeof choiceTree?.fromChoices === "function"
      ? choiceTree.fromChoices(choices, { list: false })
      : null;
    if (tree && !tree.held) Object.assign(scopes, schemaArrangeChoiceScopeOrders(key, tree));
    else scopes[`choices:${key}`] = choices.map((choice) => String(choice?.value ?? "")).filter(Boolean);
  }
  return scopes;
}

function schemaArrangeAlbumLabelFor(model, scope, id) {
  try {
    const fields = Array.isArray(model?.fields) ? model.fields : [];
    if (scope === "fields") {
      const field = fields.find((item) => String(item?.key || "") === String(id));
      return String(field?.label || field?.key || id);
    }
    const parsed = schemaArrangeParseChoiceScope(scope);
    if (parsed) {
      const fieldKey = parsed.field;
      const field = fields.find((item) => String(item?.key || "") === fieldKey);
      const choice = (Array.isArray(field?.choices) ? field.choices : [])
        .find((item) => String(item?.value ?? "") === String(id));
      const raw = String(choice?.label || choice?.value || id);
      const parts = typeof albumSchemaChoiceParts === "function"
        ? albumSchemaChoiceParts(raw)
        : { emoji: "", label: raw };
      return String(parts.label || raw);
    }
  } catch (_) {}
  return String(id);
}

function schemaArrangeAlbumScopeLabel(model, scope) {
  if (scope === "fields") return "field";
  const parsed = schemaArrangeParseChoiceScope(scope);
  if (parsed) {
    const fieldKey = parsed.field;
    const fields = Array.isArray(model?.fields) ? model.fields : [];
    const field = fields.find((item) => String(item?.key || "") === fieldKey);
    return String(field?.label || fieldKey || "choice");
  }
  return String(scope || "");
}

function schemaArrangeIsLoudAlbumReport(report) {
  try {
    if (!report || report.ok !== true) return { loud: false, reasons: [] };
    const reasons = [];
    const before = report.group_before ?? null;
    const after = report.group_after ?? null;
    if (before !== after) reasons.push("group");
    const perOp = Array.isArray(report.per_op) ? report.per_op : [];
    if (perOp.some((op) => Number.isInteger(op?.newly_invalid) && op.newly_invalid > 0)) {
      reasons.push("invalid");
    }
    if (Array.isArray(report.warnings) && report.warnings.length > 0) reasons.push("warnings");
    const tracks = Array.isArray(report.tracks) ? report.tracks : [];
    if (tracks.some((field) => Array.isArray(field?.moves) && field.moves.length > 0)) reasons.push("moves");
    return { loud: reasons.length > 0, reasons };
  } catch (_) {
    return { loud: false, reasons: [] };
  }
}

function schemaArrangeParentOf(arrangement, fieldKey, id, which = "projected") {
  try {
    const key = String(id ?? "");
    const field = String(fieldKey || "");
    if (!arrangement || !key || !field) return undefined;
    const read = which === "saved"
      ? (scope) => arrangement.saved?.(scope) || []
      : (scope) => arrangement.projected?.(scope) || [];
    for (const scope of arrangement.scopeIds?.() || []) {
      const parsed = schemaArrangeParseChoiceScope(scope);
      if (!parsed || parsed.field !== field) continue;
      if ((read(scope) || []).includes(key)) return parsed.parent == null ? null : String(parsed.parent);
    }
  } catch (_) {}
  return undefined;
}

function schemaArrangeDepthFromParents(arrangement, fieldKey, id, which) {
  let depth = 0;
  let cursor = schemaArrangeParentOf(arrangement, fieldKey, id, which);
  const seen = new Set();
  while (cursor) {
    if (seen.has(cursor)) break;
    seen.add(cursor);
    depth += 1;
    cursor = schemaArrangeParentOf(arrangement, fieldKey, cursor, which);
  }
  return depth;
}

function schemaArrangeStructureDeltas(arrangement, model) {
  const deltas = {};
  const result = { deltas, nests: 0, lifts: 0, moves: 0 };
  try {
    if (!arrangement || typeof arrangement.scopeIds !== "function") return result;
    const seen = new Set();
    for (const scope of arrangement.scopeIds()) {
      const parsed = schemaArrangeParseChoiceScope(scope);
      if (!parsed) continue;
      for (const id of arrangement.projected(scope) || []) {
        const token = `${parsed.field}\0${id}`;
        if (seen.has(token)) continue;
        seen.add(token);
        const savedParent = schemaArrangeParentOf(arrangement, parsed.field, id, "saved");
        const projectedParent = schemaArrangeParentOf(arrangement, parsed.field, id, "projected");
        if (savedParent === undefined || projectedParent === undefined) continue;
        const arrangeId = `${scope}:${id}`;
        if (String(savedParent ?? "") !== String(projectedParent ?? "")) {
          const savedDepth = schemaArrangeDepthFromParents(arrangement, parsed.field, id, "saved");
          const nextDepth = schemaArrangeDepthFromParents(arrangement, parsed.field, id, "projected");
          const kind = nextDepth > savedDepth ? "nest" : "lift";
          const parentLabel = projectedParent
            ? schemaArrangeAlbumLabelFor(model, schemaArrangeChoiceScope(parsed.field), projectedParent)
            : "top";
          deltas[arrangeId] = { kind, parent: parentLabel, parentId: projectedParent };
          if (kind === "nest") result.nests += 1;
          else result.lifts += 1;
        } else {
          const delta = arrangement.delta(scope, id);
          if (Number.isInteger(delta) && delta !== 0) {
            deltas[arrangeId] = { kind: "move", delta };
            result.moves += 1;
          }
        }
      }
    }
  } catch (_) {}
  return result;
}

function schemaArrangeStructureSummary(arrangement, model) {
  return schemaArrangeStructureDeltas(arrangement, model);
}

function schemaArrangeDeltaBadge(delta) {
  if (delta && typeof delta === "object" && !Array.isArray(delta)) {
    if (delta.kind === "nest") {
      const parent = String(delta.parent || "").trim();
      return parent ? `↳ ${parent}` : "↳";
    }
    if (delta.kind === "lift") {
      const parent = String(delta.parent || "top").trim() || "top";
      return `↰ ${parent}`;
    }
    if (delta.kind === "move") return schemaArrangeDeltaBadge(delta.delta);
    return "";
  }
  const value = Number(delta);
  if (!Number.isInteger(value) || value === 0) return "";
  return value < 0 ? `↑${-value}` : `↓${value}`;
}

function schemaArrangePendingText(arrangement, model, options = {}) {
  try {
    if (!arrangement || typeof arrangement.summary !== "function") return "";
    const summary = arrangement.summary();
    if (!summary || !summary.dirty) return "";
    const stepLabel = typeof options.stepLabel === "string" && options.stepLabel
      ? options.stepLabel
      : "u step back";
    const tidy = schemaArrangeTidyFields(arrangement, model);
    const tidyText = tidy.length
      ? ` · also tidies ${tidy.map((label) => `${label}'s`).join(" and ")} YAML into outline order · no pages move`
      : "";
    const structure = schemaArrangeStructureDeltas(arrangement, model);
    if (structure.nests > 0 || structure.lifts > 0) {
      const parts = [];
      if (structure.nests > 0) {
        parts.push(`↳ ${structure.nests} nest${structure.nests === 1 ? "" : "s"}`);
      }
      if (structure.lifts > 0) {
        parts.push(`↰ ${structure.lifts} lift${structure.lifts === 1 ? "" : "s"}`);
      }
      if (structure.moves > 0) {
        parts.push(`↕ ${structure.moves} move${structure.moves === 1 ? "" : "s"}`);
      }
      return `${parts.join(" · ")} · ⏎ preview · esc revert · ${stepLabel}${tidyText}`;
    }
    const count = Number(summary.moveCount || summary.count || 0);
    if (!count) return "";
    const noun = count === 1 ? "move" : "moves";
    let detail = "";
    const moved = Array.isArray(summary.movedIds) ? summary.movedIds : [];
    const labelFor = typeof options.labelFor === "function"
      ? options.labelFor
      : (scope, id) => schemaArrangeAlbumLabelFor(model, scope, id);
    if (count === 1 && moved.length === 1) {
      const entry = moved[0];
      const scope = typeof entry === "string" ? null : entry?.scope;
      const id = typeof entry === "string" ? entry : entry?.id;
      const scopes = typeof arrangement.scopeIds === "function" ? arrangement.scopeIds() : [];
      const targetScope = scope || scopes[0] || "fields";
      const from = typeof arrangement.saved === "function"
        ? (arrangement.saved(targetScope) || []).indexOf(id) : -1;
      const to = typeof arrangement.projected === "function"
        ? (arrangement.projected(targetScope) || []).indexOf(id) : -1;
      const label = labelFor(targetScope, id);
      if (from >= 0 && to >= 0) {
        detail = ` · ${label} ${from + 1} → ${to + 1}`;
      }
    }
    return `↕ ${count} ${noun}${detail}${tidyText} · ⏎ save · esc revert · ${stepLabel}`;
  } catch (_) {
    return "";
  }
}

function schemaArrangeCompileLiftRemove(field, value) {
  try {
    const choices = Array.isArray(field?.choices) ? field.choices : [];
    const key = String(value ?? "");
    const fieldKey = String(field?.key || "");
    if (!key || !fieldKey) return { ok: false, code: "missing" };
    const saved = choiceTree.fromChoices(choices, { list: field?.list === true });
    if (!saved || saved.held) return { ok: false, code: saved?.held ? "held" : "compile-mismatch" };
    const kids = (saved.childrenOf?.[key] || []).slice();
    const lifted = choiceTree.liftChildren(saved, key);
    if (!lifted || lifted.refused) return { ok: false, code: lifted?.reason || "lift-refused", copy: lifted?.copy };
    const compiled = choiceTree.compile(choices, lifted, { list: false });
    if (!compiled?.ok || !Array.isArray(compiled.ops)) {
      return { ok: false, code: compiled?.code || "compile-mismatch" };
    }
    const ops = compiled.ops.map((op) => ({ ...op, field: fieldKey }));
    ops.push({ op: "choice.remove", field: fieldKey, value: key });
    return { ok: true, ops, childCount: kids.length };
  } catch (_) {
    return { ok: false, code: "compile-mismatch" };
  }
}

function schemaArrangeTidyFields(arrangement, model) {
  try {
    if (!arrangement || !model || model.subtracksCapable !== true) return [];
    const changed = new Set(arrangement.summary?.().scopes || []);
    const result = [];
    for (const field of Array.isArray(model.fields) ? model.fields : []) {
      if (field?.kind !== "choices" || field?.list === true) continue;
      const key = String(field.key || "");
      const tree = choiceTree.fromChoices(Array.isArray(field.choices) ? field.choices : [], { list: false });
      if (!key || !tree || tree.held) continue;
      const touched = Object.keys(schemaArrangeChoiceScopeOrders(key, tree)).some((scope) => changed.has(scope));
      if (!touched || schemaArrangeSameOrder(tree.declared || [], choiceTree.preorder(tree) || [])) continue;
      result.push(String(field.label || key));
    }
    return result;
  } catch (_) {
    return [];
  }
}

function schemaArrangeSiblingGroupLabel(model, scope) {
  const parsed = schemaArrangeParseChoiceScope(scope);
  if (!parsed) return "choices";
  const field = (Array.isArray(model?.fields) ? model.fields : [])
    .find((item) => String(item?.key || "") === parsed.field);
  const fieldLabel = String(field?.label || parsed.field || "choices");
  if (parsed.parent == null) return `${fieldLabel}'s top-level choices`;
  const choice = (Array.isArray(field?.choices) ? field.choices : [])
    .find((item) => String(item?.value ?? "") === parsed.parent);
  const raw = String(choice?.label || choice?.value || parsed.parent);
  const parts = typeof albumSchemaChoiceParts === "function" ? albumSchemaChoiceParts(raw) : { label: raw };
  return `${String(parts.label || raw)}'s subtracks`;
}

function schemaArrangeBankLabelFor(model, scope, id) {
  try {
    const name = String(scope || "");
    const key = String(id ?? "");
    if (name === "groups") return key;
    if (name === "rules") {
      const item = (Array.isArray(model?.ruleItems) ? model.ruleItems : [])
        .find((row) => String(row?.id || "") === key);
      return String(item?.entry?.match || key);
    }
    if (name.startsWith("group:")) {
      const categories = Array.isArray(model?.categories) ? model.categories : [];
      const entry = categories.find((row) => String(row?.key || "") === key);
      return String(entry?.label || entry?.key || key);
    }
  } catch (_) {}
  return String(id ?? "");
}

function schemaArrangeBankScopeLabel(scope) {
  const name = String(scope || "");
  if (name === "groups") return "group";
  if (name === "rules") return "rule";
  if (name.startsWith("group:")) return "category";
  return name;
}

function schemaArrangeIsLoudBankReport(report, arrangement) {
  try {
    const reasons = [];
    if (arrangement && typeof arrangement.saved === "function" && typeof schemaArrangeSameOrder === "function") {
      const saved = arrangement.saved("rules") || [];
      const projected = arrangement.projected("rules") || [];
      if (saved.length && projected.length && !schemaArrangeSameOrder(saved, projected)) {
        reasons.push("rule");
      }
    }
    const shifted = report?.hotkeys?.shifted;
    if (Array.isArray(shifted) && shifted.length > 0) reasons.push("hotkey");
    if (Array.isArray(report?.warnings) && report.warnings.length > 0) reasons.push("warnings");
    return { loud: reasons.length > 0, reasons };
  } catch (_) {
    return { loud: false, reasons: [] };
  }
}

function schemaArrangeHotkeyShiftBadge(shift) {
  try {
    const from = String(shift?.from || "");
    const to = String(shift?.to || "");
    if (from.length === 1 && to.length === 1 && from.toLowerCase() !== to.toLowerCase()) {
      return `${from.toUpperCase()}→${to.toUpperCase()}`;
    }
  } catch (_) {}
  return "";
}

function schemaArrangeBankOrderDisagrees(report, arrangement, categories) {
  try {
    const listed = Array.isArray(report?.categories) ? report.categories : null;
    if (!listed || !listed.length || !arrangement || typeof arrangement.projected !== "function") {
      return false;
    }
    const groups = arrangement.projected("groups") || [];
    const rows = typeof schemaArrangeExpectedBankCategories === "function"
      ? schemaArrangeExpectedBankCategories(arrangement, Array.isArray(categories) ? categories : [], groups)
      : [];
    const want = rows
      .filter((row) => row && row.hidden !== true)
      .map((row) => String(row?.key || ""))
      .filter(Boolean);
    if (!want.length) return false;
    const wantSet = new Set(want);
    const got = listed
      .map((row) => (typeof row === "string" ? row : String(row?.key || "")))
      .filter((key) => key && wantSet.has(key));
    if (!got.length) return false;
    return typeof schemaArrangeSameOrder === "function"
      ? !schemaArrangeSameOrder(want, got)
      : want.join("\0") !== got.join("\0");
  } catch (_) {
    return false;
  }
}

function schemaArrangeCollectRects(root) {
  const rects = new Map();
  try {
    const nodes = root?.querySelectorAll?.("[data-arrange-id]") || [];
    for (const node of Array.from(nodes)) {
      const id = node.getAttribute?.("data-arrange-id");
      if (!id) continue;
      let rect = null;
      try {
        rect = node.getBoundingClientRect?.() || null;
      } catch (_) {
        rect = null;
      }
      if (rect && Number.isFinite(Number(rect.left)) && Number.isFinite(Number(rect.top))) {
        rects.set(id, { left: Number(rect.left), top: Number(rect.top) });
      } else {
        const index = Array.from(nodes).indexOf(node);
        rects.set(id, { left: 0, top: index * 24 });
      }
    }
  } catch (_) {}
  return rects;
}

function schemaArrangeReducedMotion() {
  try {
    if (typeof matchMedia === "function") {
      return matchMedia("(prefers-reduced-motion: reduce)").matches === true;
    }
  } catch (_) {}
  try {
    if (typeof globalThis !== "undefined" && globalThis.matchMedia) {
      return globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches === true;
    }
  } catch (_) {}
  return false;
}

function schemaArrangePlayFlip(root, beforeRects, options = {}) {
  try {
    if (schemaArrangeReducedMotion() && options.force !== true) return {};
    const after = schemaArrangeCollectRects(root);
    const plan = typeof arrangeFlipPlan === "function"
      ? arrangeFlipPlan(beforeRects, after)
      : {};
    const duration = Number.isFinite(Number(options.duration)) ? Number(options.duration) : 140;
    for (const [id, move] of Object.entries(plan || {})) {
      const node = root?.querySelector?.(`[data-arrange-id="${String(id).replace(/"/g, "")}"]`);
      if (!node || !node.style) continue;
      const dx = Number(move?.dx || 0);
      const dy = Number(move?.dy || 0);
      if (!dx && !dy) continue;
      try {
        node.style.transition = "none";
        node.style.transform = `translate(${dx}px, ${dy}px)`;
        const frame = () => {
          try {
            node.style.transition = `transform ${duration}ms ease-out`;
            node.style.transform = "";
            const clear = () => {
              try { node.style.transition = ""; node.style.transform = ""; } catch (_) {}
              try { node.removeEventListener?.("transitionend", clear); } catch (_) {}
            };
            try { node.addEventListener?.("transitionend", clear); } catch (_) {}
            try { globalThis.setTimeout?.(clear, duration + 60); } catch (_) {}
          } catch (_) {}
        };
        if (typeof requestAnimationFrame === "function") {
          requestAnimationFrame(() => requestAnimationFrame(frame));
        } else if (typeof globalThis.requestAnimationFrame === "function") {
          globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(frame));
        } else {
          frame();
        }
      } catch (_) {}
    }
    return plan;
  } catch (_) {
    return {};
  }
}

function schemaArrangeAnnounce(card, message) {
  try {
    if (!card || !message) return;
    let live = card.querySelector?.("[data-arrange-announcer]") || null;
    if (!live) {
      const doc = (typeof notebookDomDoc === "function" ? notebookDomDoc(card) : null)
        || card.ownerDocument || (typeof document !== "undefined" ? document : null);
      if (!doc || typeof notebookCreateEl !== "function") return;
      live = notebookCreateEl(doc, "p", "bob-album-schema-arrange-live");
      live.setAttribute("data-arrange-announcer", "true");
      live.setAttribute("role", "status");
      live.setAttribute("aria-live", "polite");
      card.appendChild(live);
    }
    try { live.removeAttribute?.("hidden"); } catch (_) {}
    if (typeof notebookSetText === "function") notebookSetText(live, String(message));
    else live.textContent = String(message);
  } catch (_) {}
}

// Shared refusal bump: a 3 px nudge that never moves layout. `sign`
// picks the direction (down for Ctrl+J and missing digits, up for
// Ctrl+K); `axis` is "y" for jumps and "x" for arrange clamps. Gated
// on reduced motion, uses node.animate when present, else a no-op.
function schemaCardBump(node, sign, options = {}) {
  try {
    if (schemaArrangeReducedMotion()) return false;
    if (!node || typeof node.animate !== "function") return false;
    const axis = options?.axis === "x" ? "x" : "y";
    const distance = Number(sign) < 0 ? -3 : 3;
    const prop = axis === "x" ? "translateX" : "translateY";
    node.animate(
      [{ transform: `${prop}(0)` }, { transform: `${prop}(${distance}px)` }, { transform: `${prop}(0)` }],
      { duration: 90, easing: "ease-out" },
    );
    return true;
  } catch (_) {
    return false;
  }
}

// Shared group reveal: scroll the chip cloud (or tile block) into view
// first, then the heading row, so the heading stays visible with as many
// choices as fit. Every hop is optional-chained, so a missing scroller
// never throws.
function schemaCardRevealGroup(head, body) {
  try { body?.scrollIntoView?.({ block: "nearest" }); } catch (_) {}
  try { head?.scrollIntoView?.({ block: "nearest" }); } catch (_) {}
}

function schemaArrangeGapBadges(count) {
  try {
    if (typeof arrangeGapHintLabels === "function") return arrangeGapHintLabels(count);
  } catch (_) {}
  return [];
}

// Shared pointer-drag controller (album now, bank later). The math and the
// caret are scope-agnostic: each card wires pointer events to placeAtGap.
// Gap numbers match the engine: gap g inserts before order[g] with the
// dragged item still in place; the two no-op gaps next to the dragged item
// are legal to hover but drop as a quiet snap-back.
function schemaDragOrientationRect(rect, horizontal) {
  if (!rect) return null;
  const start = Number(horizontal ? rect.left : rect.top);
  const end = Number(horizontal ? rect.right : rect.bottom);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return { start, end, center: (start + end) / 2 };
}

function schemaDragGapFromPoint(order, id, rects, point, orientation) {
  try {
    const horizontal = orientation === "horizontal";
    const value = Number(horizontal ? point?.x : point?.y);
    if (!Array.isArray(order) || !Number.isFinite(value)) return null;
    const get = rects instanceof Map
      ? (key) => rects.get(key)
      : (key) => rects?.[key];
    for (let index = 0; index < order.length; index += 1) {
      const span = schemaDragOrientationRect(get(order[index]), horizontal);
      if (!span) continue;
      if (value < span.center) return index;
    }
    return order.length;
  } catch (_) {
    return null;
  }
}

function schemaDragScopeAtPoint(doc, x, y) {
  try {
    const el = doc?.elementFromPoint?.(x, y) || null;
    const scope = el?.closest?.("[data-drag-scope]") || null;
    const name = scope?.getAttribute?.("data-drag-scope");
    return name ? String(name) : null;
  } catch (_) {
    return null;
  }
}

function schemaDragCollectRects(root, scope) {
  const rects = new Map();
  try {
    const nodes = root?.querySelectorAll?.("[data-arrange-id]") || [];
    for (const node of Array.from(nodes)) {
      const arrangeId = node.getAttribute?.("data-arrange-id") || "";
      const prefix = `${scope}:`;
      if (!arrangeId.startsWith(prefix)) continue;
      const id = arrangeId.slice(prefix.length);
      let rect = null;
      try {
        rect = node.getBoundingClientRect?.() || null;
      } catch (_) {
        rect = null;
      }
      if (rect && Number.isFinite(Number(rect.top)) && Number.isFinite(Number(rect.left))) {
        rects.set(id, {
          top: Number(rect.top),
          bottom: Number(rect.bottom ?? rect.top),
          left: Number(rect.left),
          right: Number(rect.right ?? rect.left),
        });
      }
    }
  } catch (_) {}
  return rects;
}

function schemaDragScopeOrientation(scope, root) {
  const name = String(scope || "");
  if (root && name.startsWith("choices:")) {
    try {
      const escaped = String(scope).replace(/"/g, "");
      const host = root.querySelector?.(`[data-schema-outline-group="${escaped}"]`)
        || root.querySelector?.(`[data-drag-scope="${escaped}"]`);
      const cls = String(host?.getAttribute?.("class") || "");
      if (cls.includes("bob-album-schema-outline-group")
        || cls.includes("bob-album-schema-outline")
        || cls.includes("is-outline")) {
        return "vertical";
      }
    } catch (_) {}
  }
  return name.startsWith("choices:") || name.startsWith("group:") ? "horizontal" : "vertical";
}

function createSchemaDragSession({ scope, id, order, legalGaps }) {
  const legal = Array.isArray(legalGaps) ? legalGaps.slice() : [];
  return {
    scope: String(scope || ""),
    id: String(id ?? ""),
    order: Array.isArray(order) ? order.slice() : [],
    legal,
    gap: null,
    hoverScope: String(scope || ""),
    valid: false,
    moved: false,
    moveTo(gap, hoverScope) {
      if (Number.isInteger(gap)) {
        this.gap = gap;
        this.moved = true;
      }
      if (hoverScope !== undefined) this.hoverScope = hoverScope == null ? null : String(hoverScope);
      this.valid = this.hoverScope === this.scope && legal.includes(this.gap);
      return this.valid;
    },
    drop() {
      if (this.hoverScope !== undefined && this.hoverScope !== null && this.hoverScope !== this.scope) {
        return { ok: false, code: "out-of-scope", gap: this.gap };
      }
      if (!Number.isInteger(this.gap)) return { ok: false, code: "no-gap", gap: this.gap };
      if (!legal.includes(this.gap)) return { ok: false, code: "no-op", gap: this.gap };
      return { ok: true, gap: this.gap };
    },
    cancel() {
      this.gap = null;
      this.valid = false;
      this.moved = false;
    },
  };
}

function schemaDragCaretEl(root) {
  try {
    return root?.querySelector?.("[data-drag-caret]") || null;
  } catch (_) {
    return null;
  }
}

function schemaDragEnsureCaret(root, doc) {
  let caret = schemaDragCaretEl(root);
  if (caret) return caret;
  try {
    const owner = doc || root?.ownerDocument || (typeof document !== "undefined" ? document : null);
    if (!owner) return null;
    if (typeof notebookCreateEl === "function") {
      caret = notebookCreateEl(owner, "div", "bob-album-schema-insert-caret");
    } else if (typeof owner.createElement === "function") {
      caret = owner.createElement("div");
      try { caret.setAttribute("class", "bob-album-schema-insert-caret"); } catch (_) {}
    } else {
      return null;
    }
    try { caret.setAttribute("data-drag-caret", "true"); } catch (_) {}
    try { caret.setAttribute("aria-hidden", "true"); } catch (_) {}
    return caret;
  } catch (_) {
    return null;
  }
}

function schemaDragScopeItems(container, scope) {
  const items = [];
  try {
    const prefix = `${scope}:`;
    const walk = (node) => {
      for (const child of Array.from(node?.children || [])) {
        if (typeof child.getAttribute === "function"
          && String(child.getAttribute("data-arrange-id") || "").startsWith(prefix)) {
          items.push(child);
        } else if (typeof child.querySelectorAll === "function") {
          for (const found of Array.from(child.querySelectorAll("[data-arrange-id]") || [])) {
            if (String(found.getAttribute?.("data-arrange-id") || "").startsWith(prefix)) items.push(found);
          }
          continue;
        }
        walk(child);
      }
    };
    walk(container);
  } catch (_) {}
  return items;
}

function schemaDragPaintCaret(root, session) {
  try {
    const existing = schemaDragCaretEl(root);
    if (!session || !Number.isInteger(session.gap)) {
      try { existing?.remove?.(); } catch (_) {
        try { existing?.parentNode?.removeChild?.(existing); } catch (_) {}
      }
      return null;
    }
    const scope = session.hoverScope || session.scope;
    const escaped = String(scope).replace(/"/g, "");
    const named = root?.querySelector?.(`[data-schema-outline-group="${escaped}"]`) || null;
    const containers = root?.querySelectorAll?.(`[data-drag-scope="${escaped}"]`) || [];
    const preferred = Array.from(containers).find((node) => {
      const cls = String(node.getAttribute?.("class") || "");
      return cls.includes("bob-album-schema-outline-group")
        || cls.includes("bob-album-schema-outline")
        || cls.includes("bob-album-schema-choice-cloud");
    });
    const container = named || preferred || Array.from(containers)[0] || null;
    if (!container) return null;
    const caret = schemaDragEnsureCaret(root, root?.ownerDocument) || schemaDragEnsureCaret(root, null);
    if (!caret) return null;
    try {
      const cls = `bob-album-schema-insert-caret${session.valid ? "" : " is-not-allowed"}`;
      if (typeof caret.setAttribute === "function") caret.setAttribute("class", cls);
      else caret.className = cls;
    } catch (_) {}
    try {
      const items = schemaDragScopeItems(container, session.scope);
      const before = items[Math.min(Math.max(session.gap, 0), items.length)] || null;
      if (typeof container.insertBefore === "function") container.insertBefore(caret, before);
      else if (typeof container.appendChild === "function" && !caret.parentNode) container.appendChild(caret);
    } catch (_) {}
    return caret;
  } catch (_) {
    return null;
  }
}

function schemaDragClearCaret(root) {
  return schemaDragPaintCaret(root, null);
}

// Nudge a scroll container when the pointer hovers near its top or bottom
// edge. Returns true when it scrolled. Pure enough for unit tests: any
// {scrollTop, scrollHeight, clientHeight} stub works.
function schemaDragAutoscrollStep(container, clientY, options = {}) {
  try {
    if (!container || !Number.isFinite(Number(clientY))) return false;
    const zone = Number.isFinite(Number(options.zone)) ? Number(options.zone) : 48;
    const speed = Number.isFinite(Number(options.speed)) ? Number(options.speed) : 12;
    let top = null;
    let height = null;
    try {
      const rect = container.getBoundingClientRect?.() || null;
      if (rect) {
        top = Number(rect.top);
        height = Number(rect.height ?? rect.bottom - rect.top);
      }
    } catch (_) {}
    if (top === null || top === undefined) {
      top = Number(container.offsetTop ?? 0);
      height = Number(container.clientHeight ?? 0);
    }
    if (!Number.isFinite(top) || !Number.isFinite(height) || height <= 0) return false;
    const y = Number(clientY);
    const max = Number(container.scrollHeight ?? 0) - Number(container.clientHeight ?? 0);
    if (!(max > 0)) return false;
    if (y < top + zone && y >= top - zone) {
      container.scrollTop = Math.max(0, Number(container.scrollTop ?? 0) - speed);
      return true;
    }
    if (y > top + height - zone && y <= top + height + zone) {
      container.scrollTop = Math.min(max, Number(container.scrollTop ?? 0) + speed);
      return true;
    }
    return false;
  } catch (_) {
    return false;
  }
}
