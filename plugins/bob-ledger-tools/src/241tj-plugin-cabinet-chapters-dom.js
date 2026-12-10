// DOM for the Ref Card Chapters cabinet: slim proportional spine plus
// ringed stored-catalog rows. Reuses the task-link ring host; never forks
// state interpretation or writes markers into Markdown.
function cabinetChaptersCreateEl(doc, tag, className) {
  try {
    if (typeof propertyCardCabinetCreateEl === "function") {
      return propertyCardCabinetCreateEl(doc, tag, className);
    }
  } catch (_) {}
  try {
    const node = doc.createElement(tag);
    if (className) node.setAttribute("class", className);
    return node;
  } catch (_) {
    return null;
  }
}

function cabinetChaptersSetText(node, text) {
  try {
    if (typeof propertyCardCabinetSetText === "function") {
      propertyCardCabinetSetText(node, text);
      return;
    }
  } catch (_) {}
  try { node.textContent = text; } catch (_) {}
}

function cabinetChaptersRingEl(doc, ringState, label) {
  try {
    if (!ringState || typeof buildTaskLinkMarkElement !== "function") return null;
    return buildTaskLinkMarkElement(doc, { state: ringState, tooltip: label || "" });
  } catch (_) {
    return null;
  }
}

function cabinetChaptersUnknownGlyph(doc, label) {
  const glyph = cabinetChaptersCreateEl(doc, "span", "bob-task-link-mark bob-chapter-state-unknown");
  if (!glyph) return null;
  try {
    glyph.setAttribute("data-state", "unknown");
    glyph.setAttribute("role", "img");
    glyph.setAttribute("aria-label", label || "Unknown");
    glyph.setAttribute("data-tooltip-position", "top");
  } catch (_) {}
  cabinetChaptersSetText(glyph, "•");
  return glyph;
}

function cabinetChaptersOpenHref(plugin, path, href, event) {
  try {
    if (!href) return;
    if (plugin && typeof plugin.homeCardOpenPath === "function") {
      void plugin.homeCardOpenPath(href, path, event);
      return;
    }
    const workspace = plugin?.app?.workspace;
    if (workspace && typeof workspace.openLinkText === "function") {
      void workspace.openLinkText(href, path || "", false);
    }
  } catch (_) {}
}

function cabinetChaptersBindLink(link, plugin, path, href) {
  try {
    if (!link || !href) return;
    link.addEventListener?.("click", (event) => {
      try {
        event.preventDefault?.();
        event.stopPropagation?.();
      } catch (_) {}
      cabinetChaptersOpenHref(plugin, path, href, event);
    });
  } catch (_) {}
}

function cabinetChaptersBuildSpine(doc, spine) {
  const host = cabinetChaptersCreateEl(doc, "div", "bob-chapters-spine");
  if (!host) return null;
  try {
    host.setAttribute("role", "img");
    const labels = (Array.isArray(spine?.segments) ? spine.segments : [])
      .map((segment) => `${segment.label}: ${segment.current ? "current, " : ""}${segment.stateLabel}`)
      .join("; ");
    const geometry = spine?.proportional === true
      ? "Chapter lengths are proportional."
      : "Chapter lengths are unavailable; segments are equal.";
    host.setAttribute("aria-label", labels ? `Chapter spine. ${geometry} ${labels}` : `Chapter spine. ${geometry}`);
  } catch (_) {}
  if (spine?.unavailable === true) {
    try { host.setAttribute("data-lengths", "unavailable"); } catch (_) {}
  } else {
    try { host.setAttribute("data-lengths", "proportional"); } catch (_) {}
  }
  const segments = Array.isArray(spine?.segments) ? spine.segments : [];
  if (segments.length === 0) return host;
  for (const segment of segments) {
    const el = cabinetChaptersCreateEl(doc, "span", "bob-chapters-spine-segment");
    if (!el) continue;
    try {
      const state = segment.current ? "current" : (segment.ringState || "unknown");
      el.setAttribute("data-state", state);
      if (segment.current) el.setAttribute("data-current", "true");
      el.setAttribute("title", `${segment.label} · ${segment.stateLabel}`);
      const percent = Math.max(0, Number(segment.weight) || 0) * 100;
      el.setAttribute("style", `flex: ${Math.max(percent, 2)} 1 0`);
    } catch (_) {}
    try { host.appendChild(el); } catch (_) {}
  }
  return host;
}

function cabinetChaptersBuildRow(doc, item, plugin, path) {
  if (!item || item.kind !== "chapter") return null;
  const row = cabinetChaptersCreateEl(doc, "li", "bob-chapters-row");
  if (!row) return null;
  try {
    row.setAttribute("data-block-id", item.blockId || "");
    if (item.current) row.setAttribute("data-current", "true");
    if (item.ringState) row.setAttribute("data-state", item.ringState);
  } catch (_) {}
  const ring = cabinetChaptersRingEl(doc, item.ringState, item.stateLabel)
    || cabinetChaptersUnknownGlyph(doc, item.stateLabel);
  if (ring) {
    try { row.appendChild(ring); } catch (_) {}
  }
  const link = cabinetChaptersCreateEl(doc, "a", "internal-link bob-chapters-link");
  if (link) {
    try {
      link.setAttribute("data-href", item.href || "");
      link.setAttribute("href", item.href || "");
    } catch (_) {}
    cabinetChaptersSetText(link, item.label || item.blockId || "Chapter");
    cabinetChaptersBindLink(link, plugin, path, item.href);
    try { row.appendChild(link); } catch (_) {}
  }
  const label = cabinetChaptersCreateEl(doc, "span", "bob-chapters-state");
  if (label) {
    cabinetChaptersSetText(label, item.stateLabel || "Unknown");
    try { row.appendChild(label); } catch (_) {}
  }
  return row;
}

function cabinetChaptersBuildBody(plugin, context = {}) {
  try {
    const doc = context.doc;
    const container = context.container;
    const path = cabinetChaptersPath(context.path);
    const join = context.join;
    if (!doc || !container) return false;
    while (container.firstChild) {
      try { container.removeChild(container.firstChild); } catch (_) { break; }
    }
    const root = cabinetChaptersCreateEl(doc, "div", "bob-cabinet-content bob-chapters-body");
    if (!root) return false;
    try { container.appendChild(root); } catch (_) { return false; }
    const items = Array.isArray(join?.items) ? join.items : [];
    const chapters = items.filter((item) => item && item.kind === "chapter");
    if (join?.empty === true || chapters.length === 0) {
      const empty = cabinetChaptersCreateEl(doc, "p", "bob-chapters-empty");
      cabinetChaptersSetText(empty, CABINET_CHAPTERS_EMPTY);
      if (empty) root.appendChild(empty);
      return true;
    }
    const spine = cabinetChaptersBuildSpine(doc, cabinetChaptersSpineGeometry(join));
    if (spine) root.appendChild(spine);
    const list = cabinetChaptersCreateEl(doc, "ul", "bob-chapters-list");
    if (!list) return true;
    try {
      list.setAttribute("role", "list");
    } catch (_) {}
    let lastPart = "";
    for (const item of items) {
      if (!item) continue;
      if (item.kind === "part") {
        lastPart = item.title || "";
        const heading = cabinetChaptersCreateEl(doc, "li", "bob-chapters-part");
        if (heading) {
          try { heading.setAttribute("aria-label", `Part ${lastPart}`); } catch (_) {}
          cabinetChaptersSetText(heading, lastPart);
          list.appendChild(heading);
        }
        continue;
      }
      if (item.kind !== "chapter") continue;
      const row = cabinetChaptersBuildRow(doc, item, plugin, path);
      if (row) list.appendChild(row);
    }
    root.appendChild(list);
    return true;
  } catch (_) {
    return false;
  }
}
